import { NextResponse, type NextRequest } from "next/server";
import {
  ServerNotFoundError,
  getAdapter,
  getServerConfigForAdapter,
} from "@/lib/adapters";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { formatSqlLiteral } from "@/lib/backups";
import { getClientIp } from "@/lib/rate-limit";
import {
  sanitizeDownloadFilename,
  sanitizeErrorMessage,
} from "@/lib/security";
import {
  ValidationError,
  clampRowLimit,
  quoteIdentifier,
} from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  let str =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  // Neutralize CSV formula injection in spreadsheet apps (Excel, Sheets, LibreOffice)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeSqlComment(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

function handleRouteError(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof AuthConfigError) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  if (err instanceof ValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof ServerNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  return NextResponse.json(
    { error: sanitizeErrorMessage(err) },
    { status: 500 }
  );
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const sp = request.nextUrl.searchParams;

    const database = sp.get("database")?.trim() || undefined;
    const schema = sp.get("schema")?.trim() || undefined;
    const objectName = (sp.get("object") ?? sp.get("objectName") ?? "").trim();
    const format = (sp.get("format") ?? "json").trim().toLowerCase();
    const rawLimit = sp.get("limit");
    let limit = 1000;
    if (rawLimit !== null && rawLimit.trim() !== "") {
      const numeric = Number(rawLimit);
      if (!Number.isFinite(numeric)) {
        throw new ValidationError("Query parameter 'limit' must be a number");
      }
      limit = clampRowLimit(numeric);
    }

    if (!objectName) {
      throw new ValidationError("Query parameter 'object' is required");
    }

    if (format !== "sql" && format !== "csv" && format !== "json") {
      throw new ValidationError("Format must be one of: sql, csv, json");
    }

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      if (format === "sql" && !adapter.capabilities.supportsSqlQuery) {
        throw new ValidationError(
          `SQL export is not supported for engine "${adapter.engine}"`
        );
      }

      const data = await adapter.browseData({
        database,
        schema,
        objectName,
        page: 1,
        limit,
      });

      const safeFileBase = objectName.replace(/[^a-zA-Z0-9_-]/g, "_") || "export";
      let body = "";
      let contentType = "application/octet-stream";

      if (format === "json") {
        body = JSON.stringify(data.rows, null, 2);
        contentType = "application/json; charset=utf-8";
      } else if (format === "csv") {
        const header = data.columns.map(escapeCsvCell).join(",");
        const lines = data.rows.map((row) =>
          data.columns.map((col) => escapeCsvCell(row[col])).join(",")
        );
        body = [header, ...lines].join("\r\n");
        contentType = "text/csv; charset=utf-8";
      } else {
        const tableRef =
          schema && serverConfig.engine === "postgres"
            ? `${quoteIdentifier("postgres", schema)}.${quoteIdentifier(
                "postgres",
                objectName
              )}`
            : quoteIdentifier(serverConfig.engine, objectName);

        const colList = data.columns
          .map((c) => quoteIdentifier(serverConfig.engine, c))
          .join(", ");

        const headerComments = [
          `-- DB Manager SQL Export`,
          `-- Server: ${sanitizeSqlComment(serverConfig.name)} (${serverConfig.engine})`,
          `-- Table: ${sanitizeSqlComment(`${schema ? `${schema}.` : ""}${objectName}`)}`,
          `-- Rows exported: ${data.rows.length}${
            data.totalCount && data.totalCount > data.rows.length
              ? ` of ${data.totalCount} (capped at ${limit})`
              : ""
          }`,
          `-- Exported at: ${new Date().toISOString()}`,
          "",
        ];

        const inserts = data.rows.map((row) => {
          const vals = data.columns
            .map((col) => formatSqlLiteral(row[col], serverConfig.engine))
            .join(", ");
          return `INSERT INTO ${tableRef} (${colList}) VALUES (${vals});`;
        });

        body = [...headerComments, ...inserts, ""].join("\n");
        contentType = "application/sql; charset=utf-8";
      }

      recordAuditLog({
        actor: session.username,
        action: "data.export",
        target: `${serverConfig.name}/${objectName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Exported ${data.rows.length} row(s) as ${format.toUpperCase()}`,
      });

      return new NextResponse(body, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": `attachment; filename="${sanitizeDownloadFilename(`${safeFileBase}.${format}`)}"`,
          "Cache-Control": "no-store, max-age=0",
        },
      });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
