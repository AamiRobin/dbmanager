import crypto from "node:crypto";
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
import { getDb } from "@/lib/db";
import { queryHistory } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertQueryAllowedForServer,
  redactSensitiveQueryText,
  sanitizeErrorMessage,
} from "@/lib/security";
import { ValidationError, executeQuerySchema } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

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

    const parsed = executeQuerySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid query payload",
        },
        { status: 400 }
      );
    }

    const { database, query, timeoutMs, limit } = parsed.data;
    const serverConfig = await getServerConfigForAdapter(id);

    try {
      assertQueryAllowedForServer(serverConfig, query);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "query.execute",
        target: `${serverConfig.name}/${database?.trim() || serverConfig.databaseName || "default"}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Write/DDL query blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);

    const effectiveDatabase =
      database?.trim() ||
      serverConfig.databaseName?.trim() ||
      (serverConfig.engine === "redis" ? "0" : "default");

    const db = getDb();
    const startedAt = performance.now();

    try {
      const result = await adapter.executeQuery(query, {
        database,
        timeoutMs,
        limit,
      });

      await db.insert(queryHistory).values({
        id: crypto.randomUUID(),
        serverId: serverConfig.id,
        databaseName: effectiveDatabase,
        queryText: redactSensitiveQueryText(query),
        durationMs: Math.max(0, Math.round(result.executionTimeMs)),
        rowCount: result.rowCount,
        status: "success",
        errorMessage: null,
        executedAt: Date.now(),
      });

      return NextResponse.json(result, { status: 200 });
    } catch (execErr) {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      const errorMessage = sanitizeErrorMessage(execErr);

      await db
        .insert(queryHistory)
        .values({
          id: crypto.randomUUID(),
          serverId: serverConfig.id,
          databaseName: effectiveDatabase,
          queryText: redactSensitiveQueryText(query),
          durationMs,
          rowCount: null,
          status: "error",
          errorMessage,
          executedAt: Date.now(),
        })
        .catch(() => {});

      return NextResponse.json({ error: errorMessage }, { status: 400 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
