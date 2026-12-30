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
import { restoreDatabaseContent } from "@/lib/backups";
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

const restoreSchema = z.object({
  database: z.string().trim().optional(),
  format: z.enum(["sql", "json"]),
  content: z
    .string()
    .min(1, "Backup content cannot be empty")
    .max(5_000_000, "Backup file exceeds 5 MB upload limit"),
});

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

    const parsed = restoreSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid restore payload" },
        { status: 400 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "backup.restore",
        target: `${serverConfig.name}/${parsed.data.database ?? "default"}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);
    try {
      const result = await restoreDatabaseContent({
        adapter,
        serverConfig,
        databaseName: parsed.data.database,
        format: parsed.data.format,
        content: parsed.data.content,
      });

      recordAuditLog({
        actor: session.username,
        action: "backup.restore",
        target: `${serverConfig.name}/${parsed.data.database ?? "default"}`,
        status: result.executedCount > 0 ? "success" : "failure",
        ip: getClientIp(request.headers),
        details: `Restored ${result.executedCount} statement(s)/row(s), ${result.failedCount} failed`,
      });

      return NextResponse.json(result, {
        status: result.executedCount > 0 ? 200 : 400,
      });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof ReadOnlyServerError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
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
