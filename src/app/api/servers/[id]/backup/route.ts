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
import { generateDatabaseDump } from "@/lib/backups";
import { getClientIp } from "@/lib/rate-limit";
import {
  sanitizeDownloadFilename,
  sanitizeErrorMessage,
} from "@/lib/security";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const sp = request.nextUrl.searchParams;
    const databaseName = sp.get("database")?.trim() || undefined;
    const rawFormat = (sp.get("format") ?? "sql").trim().toLowerCase();

    if (rawFormat !== "sql" && rawFormat !== "json") {
      throw new ValidationError("Backup format must be 'sql' or 'json'");
    }

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      const format: "sql" | "json" =
        rawFormat === "sql" && !adapter.capabilities.supportsSqlQuery
          ? "json"
          : rawFormat;

      const dump = await generateDatabaseDump({
        adapter,
        serverConfig,
        databaseName,
        format,
      });

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const safeName =
        (databaseName || serverConfig.name)
          .split("/")
          .pop()
          ?.replace(/[^a-zA-Z0-9_-]/g, "_") || "database";

      recordAuditLog({
        actor: session.username,
        action: "backup.download",
        target: `${serverConfig.name}/${databaseName ?? "default"}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Downloaded ${format.toUpperCase()} dump (${dump.tableCount} tables, ${dump.rowCount} rows)`,
      });

      return new NextResponse(dump.content, {
        status: 200,
        headers: {
          "Content-Type": dump.contentType,
          "Content-Disposition": `attachment; filename="${sanitizeDownloadFilename(`${safeName}_${stamp}.${format}`)}"`,
          "Cache-Control": "no-store, max-age=0",
        },
      });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ServerNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof AuthConfigError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }
}
