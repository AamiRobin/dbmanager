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
  projectDatabases,
  projects,
  servers,
  toPublicProjectDatabase,
} from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/security";
import { DDL_IDENTIFIER_REGEX, ValidationError } from "@/lib/validators";

const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => DDL_IDENTIFIER_REGEX.test(v), {
      message: "Slug must match /^[a-z][a-z0-9_]{1,40}$/",
    })
    .optional(),
  description: z.string().trim().max(300).nullable().optional(),
  environment: z
    .enum(["production", "staging", "development"])
    .optional()
    .default("production"),
});

function toSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const prefixed = /^[a-z]/.test(base) ? base : `p_${base || "project"}`;
  return prefixed.slice(0, 32).padEnd(2, "x");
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
  return NextResponse.json(
    { error: sanitizeErrorMessage(err) },
    { status: 500 }
  );
}

export async function GET() {
  try {
    await requireSession();
    const db = getDb();
    const allProjects = db
      .select()
      .from(projects)
      .orderBy(desc(projects.createdAt))
      .all();
    const allDbs = db.select().from(projectDatabases).all();
    const allServers = db.select().from(servers).all();
    const serverNameById = new Map(allServers.map((s) => [s.id, s.name]));

    const enriched = allProjects.map((project) => ({
      ...project,
      databases: allDbs
        .filter((d) => d.projectId === project.id)
        .map((d) => ({
          ...toPublicProjectDatabase(d),
          serverName: serverNameById.get(d.serverId) ?? "Unknown Server",
        })),
    }));

    return NextResponse.json({ projects: enriched }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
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

    const parsed = createProjectSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid project payload" },
        { status: 400 }
      );
    }

    const slug = parsed.data.slug ?? toSlug(parsed.data.name);
    if (!DDL_IDENTIFIER_REGEX.test(slug)) {
      throw new ValidationError(
        "Project slug must match /^[a-z][a-z0-9_]{1,40}$/"
      );
    }

    const db = getDb();
    const existing = db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, slug))
      .limit(1)
      .all();

    if (existing.length > 0) {
      return NextResponse.json(
        { error: `A project with slug "${slug}" already exists` },
        { status: 409 }
      );
    }

    const now = Date.now();
    const [created] = db
      .insert(projects)
      .values({
        id: crypto.randomUUID(),
        name: parsed.data.name,
        slug,
        description: parsed.data.description?.trim() || null,
        environment: parsed.data.environment,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();

    recordAuditLog({
      actor: session.username,
      action: "project.create",
      target: `${created.name} (${created.slug})`,
      status: "success",
      ip: getClientIp(request.headers),
      details: `Environment: ${created.environment}`,
    });

    return NextResponse.json(
      { project: { ...created, databases: [] } },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
