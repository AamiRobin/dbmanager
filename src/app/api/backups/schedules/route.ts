import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  backupDestinations,
  backupRuns,
  backupSchedules,
  projects,
  servers,
} from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { isValidCronExpression } from "@/lib/scheduler";
import { sanitizeErrorMessage } from "@/lib/security";

const createScheduleSchema = z.object({
  projectId: z.string().trim().nullable().optional(),
  serverId: z.string().trim().min(1, "Server is required"),
  databaseName: z.string().trim().min(1, "Database name is required").max(256),
  destinationId: z.string().trim().min(1, "Destination is required"),
  cronExpression: z
    .string()
    .trim()
    .min(5, "Cron expression is required")
    .max(64)
    .refine(
      (v) => isValidCronExpression(v),
      "Cron expression must be a valid 5-field UTC schedule (e.g. '0 2 * * *')"
    ),
  format: z.enum(["sql", "json"]).optional().default("sql"),
  retentionCount: z.number().int().min(1).max(365).optional().default(7),
  enabled: z.boolean().optional().default(true),
});

export async function GET() {
  try {
    await requireSession();
    const db = getDb();
    const schedules = db
      .select()
      .from(backupSchedules)
      .orderBy(desc(backupSchedules.createdAt))
      .all();
    const runs = db
      .select()
      .from(backupRuns)
      .orderBy(desc(backupRuns.createdAt))
      .limit(100)
      .all();
    const allServers = db.select().from(servers).all();
    const allDests = db.select().from(backupDestinations).all();

    const serverMap = new Map(allServers.map((s) => [s.id, s.name]));
    const destMap = new Map(allDests.map((d) => [d.id, d.name]));

    return NextResponse.json(
      {
        schedules: schedules.map((s) => ({
          ...s,
          serverName: serverMap.get(s.serverId) ?? "Unknown Server",
          destinationName: destMap.get(s.destinationId) ?? "Unknown",
        })),
        runs: runs.map((r) => {
          const { localPath: _omittedLocalPath, ...safeRun } = r;
          void _omittedLocalPath;
          return {
            ...safeRun,
            serverName: serverMap.get(r.serverId) ?? "Unknown Server",
            destinationName: r.destinationId
              ? destMap.get(r.destinationId) ?? "Local"
              : "On-demand",
          };
        }),
      },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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

    const parsed = createScheduleSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid schedule payload" },
        { status: 400 }
      );
    }

    const now = Date.now();
    const db = getDb();

    const [serverRow] = db
      .select({ id: servers.id })
      .from(servers)
      .where(eq(servers.id, parsed.data.serverId))
      .limit(1)
      .all();
    if (!serverRow) {
      return NextResponse.json({ error: "Server not found" }, { status: 404 });
    }

    const [destRow] = db
      .select({ id: backupDestinations.id })
      .from(backupDestinations)
      .where(eq(backupDestinations.id, parsed.data.destinationId))
      .limit(1)
      .all();
    if (!destRow) {
      return NextResponse.json(
        { error: "Backup destination not found" },
        { status: 404 }
      );
    }

    if (parsed.data.projectId) {
      const [projRow] = db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, parsed.data.projectId))
        .limit(1)
        .all();
      if (!projRow) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 });
      }
    }

    const [created] = db
      .insert(backupSchedules)
      .values({
        id: crypto.randomUUID(),
        projectId: parsed.data.projectId ?? null,
        serverId: parsed.data.serverId,
        databaseName: parsed.data.databaseName,
        destinationId: parsed.data.destinationId,
        cronExpression: parsed.data.cronExpression,
        format: parsed.data.format,
        retentionCount: parsed.data.retentionCount,
        enabled: parsed.data.enabled,
        lastRunAt: null,
        lastStatus: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();

    recordAuditLog({
      actor: session.username,
      action: "backup.schedule.create",
      target: `${created.databaseName} (${created.cronExpression})`,
      status: "success",
      ip: getClientIp(request.headers),
    });

    return NextResponse.json({ schedule: created }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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

export async function DELETE(request: NextRequest) {
  try {
    const session = await requireSession();
    const id = request.nextUrl.searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json(
        { error: "Query parameter 'id' is required" },
        { status: 400 }
      );
    }

    const db = getDb();
    const deleted = db
      .delete(backupSchedules)
      .where(eq(backupSchedules.id, id))
      .returning({
        id: backupSchedules.id,
        databaseName: backupSchedules.databaseName,
      })
      .all();

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
    }

    recordAuditLog({
      actor: session.username,
      action: "backup.schedule.delete",
      target: deleted[0].databaseName,
      status: "success",
      ip: getClientIp(request.headers),
    });

    return NextResponse.json({ ok: true, id }, { status: 200 });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
