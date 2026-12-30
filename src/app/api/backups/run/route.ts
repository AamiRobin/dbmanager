import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import {
  ensureDefaultLocalDestination,
  executeBackupRun,
} from "@/lib/backups";
import { getDb } from "@/lib/db";
import { backupSchedules } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError } from "@/lib/validators";

const runBackupSchema = z.object({
  scheduleId: z.string().trim().optional(),
  projectId: z.string().trim().nullable().optional(),
  serverId: z.string().trim().optional(),
  databaseName: z.string().trim().optional(),
  destinationId: z.string().trim().optional(),
  format: z.enum(["sql", "json"]).optional().default("sql"),
});

export async function POST(request: NextRequest) {
  try {
    const session = await requireSession();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = runBackupSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid backup payload" },
        { status: 400 }
      );
    }

    const db = getDb();
    let serverId = parsed.data.serverId;
    let databaseName = parsed.data.databaseName;
    let destinationId = parsed.data.destinationId;
    let format = parsed.data.format;
    let projectId = parsed.data.projectId ?? null;
    let retentionCount: number | undefined;

    if (parsed.data.scheduleId) {
      const [sched] = db
        .select()
        .from(backupSchedules)
        .where(eq(backupSchedules.id, parsed.data.scheduleId))
        .limit(1)
        .all();

      if (!sched) {
        return NextResponse.json(
          { error: "Backup schedule not found" },
          { status: 404 }
        );
      }
      serverId = sched.serverId;
      databaseName = sched.databaseName;
      destinationId = sched.destinationId;
      format = sched.format;
      projectId = sched.projectId;
      retentionCount = sched.retentionCount;
    }

    if (!serverId) {
      throw new ValidationError("serverId or scheduleId is required");
    }

    if (!destinationId) {
      destinationId = ensureDefaultLocalDestination().id;
    }

    const run = await executeBackupRun({
      serverId,
      databaseName: databaseName || "default",
      destinationId,
      format,
      projectId,
      scheduleId: parsed.data.scheduleId ?? null,
      retentionCount,
    });

    recordAuditLog({
      actor: session.username,
      action: "backup.run",
      target: run.databaseName,
      status: run.status === "success" ? "success" : "failure",
      ip: getClientIp(request.headers),
      details:
        run.status === "success"
          ? `Saved ${run.fileName} (${run.sizeBytes} bytes)`
          : run.errorMessage,
    });

    const { localPath: _omittedLocalPath, ...safeRun } = run;
    void _omittedLocalPath;
    return NextResponse.json(
      { run: safeRun },
      { status: run.status === "success" ? 201 : 500 }
    );
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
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
