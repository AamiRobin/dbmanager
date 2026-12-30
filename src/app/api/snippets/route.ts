import crypto from "node:crypto";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { ServerNotFoundError } from "@/lib/adapters";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  DB_ENGINES,
  savedSnippets,
  servers,
  type DbEngine,
} from "@/lib/db/schema";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, createSnippetSchema } from "@/lib/validators";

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
  return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    await requireSession();
    const sp = request.nextUrl.searchParams;
    const serverId = sp.get("serverId")?.trim() || undefined;
    const rawEngine = sp.get("engine")?.trim() || undefined;

    let engine: DbEngine | undefined;
    if (rawEngine) {
      if (!(DB_ENGINES as readonly string[]).includes(rawEngine)) {
        throw new ValidationError(`Unsupported engine filter: "${rawEngine}"`);
      }
      engine = rawEngine as DbEngine;
    }

    const conditions: SQL[] = [];
    if (serverId) {
      conditions.push(eq(savedSnippets.serverId, serverId));
    }
    if (engine) {
      conditions.push(eq(savedSnippets.engine, engine));
    }

    const db = getDb();
    const snippets =
      conditions.length > 0
        ? await db
            .select()
            .from(savedSnippets)
            .where(and(...conditions))
            .orderBy(desc(savedSnippets.updatedAt))
        : await db
            .select()
            .from(savedSnippets)
            .orderBy(desc(savedSnippets.updatedAt));

    return NextResponse.json({ snippets }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireSession();

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = createSnippetSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid snippet payload",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const db = getDb();

    if (data.serverId) {
      const [server] = await db
        .select({ id: servers.id })
        .from(servers)
        .where(eq(servers.id, data.serverId))
        .limit(1);

      if (!server) {
        throw new ServerNotFoundError(data.serverId);
      }
    }

    const now = Date.now();
    const [snippet] = await db
      .insert(savedSnippets)
      .values({
        id: crypto.randomUUID(),
        serverId: data.serverId ?? null,
        engine: data.engine,
        title: data.title,
        description: data.description?.trim() || null,
        queryText: data.queryText,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return NextResponse.json({ snippet }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requireSession();
    const id = request.nextUrl.searchParams.get("id")?.trim();

    if (!id) {
      return NextResponse.json(
        { error: "Query parameter 'id' is required" },
        { status: 400 }
      );
    }

    const db = getDb();
    const deleted = await db
      .delete(savedSnippets)
      .where(eq(savedSnippets.id, id))
      .returning({ id: savedSnippets.id });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Snippet not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
