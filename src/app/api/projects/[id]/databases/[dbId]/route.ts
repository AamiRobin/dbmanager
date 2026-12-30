import { and, eq } from "drizzle-orm";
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
import { getDb } from "@/lib/db";
import { projectDatabases } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string; dbId: string }>;
};

const deleteProjectDbSchema = z.object({
  confirmName: z.string().trim().min(1),
  dropRemote: z.boolean().optional().default(false),
});

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id: projectId, dbId } = await context.params;
    const db = getDb();

    const [row] = db
      .select()
      .from(projectDatabases)
      .where(
        and(
          eq(projectDatabases.id, dbId),
          eq(projectDatabases.projectId, projectId)
        )
      )
      .limit(1)
      .all();

    if (!row) {
      return NextResponse.json(
        { error: "Project database not found" },
        { status: 404 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = deleteProjectDbSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        { status: 400 }
      );
    }

    if (parsed.data.confirmName !== row.databaseName) {
      throw new ValidationError(
        "Confirmation name must exactly match the database name"
      );
    }

    if (parsed.data.dropRemote) {
      const serverConfig = await getServerConfigForAdapter(row.serverId);
      try {
        assertServerWritable(serverConfig);
      } catch (roErr) {
        recordAuditLog({
          actor: session.username,
          action: "project.db.deprovision",
          target: `${serverConfig.name}/${row.databaseName}`,
          status: "blocked",
          ip: getClientIp(request.headers),
          details: "Blocked by Read-Only Safe Mode",
        });
        throw roErr;
      }

      const adapter = getAdapter(serverConfig);
      try {
        if (adapter.capabilities.supportsProvisioning) {
          await adapter.deleteDatabase(row.databaseName);
          if (adapter.dropUser) {
            await adapter
              .dropUser(row.username, row.databaseName)
              .catch(() => {});
          }
        }
      } finally {
        await adapter.close().catch(() => {});
      }
    }

    db.delete(projectDatabases).where(eq(projectDatabases.id, row.id)).run();

    recordAuditLog({
      actor: session.username,
      action: parsed.data.dropRemote
        ? "project.db.deprovision"
        : "project.db.unlink",
      target: row.databaseName,
      status: "success",
      ip: getClientIp(request.headers),
      details: parsed.data.dropRemote
        ? `Dropped remote database and scoped user "${row.username}"`
        : "Unlinked database from project metadata",
    });

    return NextResponse.json({ ok: true, id: row.id }, { status: 200 });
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
