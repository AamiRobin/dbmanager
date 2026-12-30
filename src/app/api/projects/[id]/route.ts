import { eq } from "drizzle-orm";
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
  projectDatabases,
  projects,
  servers,
  toPublicProjectDatabase,
} from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  environment: z.enum(["production", "staging", "development"]).optional(),
});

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
  return NextResponse.json(
    { error: sanitizeErrorMessage(err) },
    { status: 500 }
  );
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;
    const db = getDb();
    const [project] = db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1)
      .all();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const dbs = db
      .select()
      .from(projectDatabases)
      .where(eq(projectDatabases.projectId, id))
      .all();
    const allServers = db.select().from(servers).all();
    const serverById = new Map(allServers.map((s) => [s.id, s]));

    return NextResponse.json(
      {
        project: {
          ...project,
          databases: dbs.map((d) => {
            const srv = serverById.get(d.serverId);
            return {
              ...toPublicProjectDatabase(d),
              serverName: srv?.name ?? "Unknown Server",
              serverReadOnly: Boolean(srv?.readOnly),
            };
          }),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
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

    const parsed = updateProjectSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid update payload" },
        { status: 400 }
      );
    }

    const db = getDb();
    const [existing] = db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1)
      .all();

    if (!existing) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const [updated] = db
      .update(projects)
      .set({
        name: parsed.data.name ?? existing.name,
        description:
          parsed.data.description !== undefined
            ? parsed.data.description?.trim() || null
            : existing.description,
        environment: parsed.data.environment ?? existing.environment,
        updatedAt: Date.now(),
      })
      .where(eq(projects.id, id))
      .returning()
      .all();

    recordAuditLog({
      actor: session.username,
      action: "project.update",
      target: `${updated.name} (${updated.slug})`,
      status: "success",
      ip: getClientIp(request.headers),
    });

    return NextResponse.json({ project: updated }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const db = getDb();

    const deleted = db
      .delete(projects)
      .where(eq(projects.id, id))
      .returning({ id: projects.id, name: projects.name, slug: projects.slug })
      .all();

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    recordAuditLog({
      actor: session.username,
      action: "project.delete",
      target: `${deleted[0].name} (${deleted[0].slug})`,
      status: "success",
      ip: getClientIp(request.headers),
      details: "Removed project metadata (remote databases untouched unless deprovisioned)",
    });

    return NextResponse.json({ ok: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
