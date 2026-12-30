import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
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
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const importPayloadSchema = z.object({
  database: z.string().optional(),
  schema: z.string().optional(),
  objectName: z.string().trim().min(1, "Object name is required"),
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, "Provide at least 1 row to import")
    .max(1000, "Maximum 1,000 rows per import batch"),
});

function handleRouteError(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof ReadOnlyServerError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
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

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = importPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid import payload",
        },
        { status: 400 }
      );
    }

    const { database, schema, objectName, rows } = parsed.data;
    const serverConfig = await getServerConfigForAdapter(id);

    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "data.import",
        target: `${serverConfig.name}/${objectName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);
    try {
      let insertedCount = 0;
      const errors: Array<{ rowIndex: number; error: string }> = [];

      for (let i = 0; i < rows.length; i++) {
        try {
          await adapter.insertRecord(
            { database, schema, objectName },
            rows[i]
          );
          insertedCount += 1;
        } catch (rowErr) {
          if (errors.length < 20) {
            errors.push({
              rowIndex: i + 1,
              error: sanitizeErrorMessage(rowErr),
            });
          }
        }
      }

      const failedCount = rows.length - insertedCount;

      recordAuditLog({
        actor: session.username,
        action: "data.import",
        target: `${serverConfig.name}/${objectName}`,
        status: failedCount === rows.length ? "failure" : "success",
        ip: getClientIp(request.headers),
        details: `Imported ${insertedCount}/${rows.length} row(s)`,
      });

      return NextResponse.json(
        { insertedCount, failedCount, totalRows: rows.length, errors },
        { status: insertedCount > 0 ? 201 : 400 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
