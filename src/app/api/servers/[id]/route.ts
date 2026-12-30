import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { ServerNotFoundError } from "@/lib/adapters";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { servers, toPublicServer } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, updateServerSchema } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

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
    const [row] = await db
      .select()
      .from(servers)
      .where(eq(servers.id, id))
      .limit(1);

    if (!row) {
      throw new ServerNotFoundError(id);
    }

    return NextResponse.json({ server: toPublicServer(row) }, { status: 200 });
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

    const parsed = updateServerSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid server update payload",
        },
        { status: 400 }
      );
    }

    const db = getDb();
    const [existing] = await db
      .select()
      .from(servers)
      .where(eq(servers.id, id))
      .limit(1);

    if (!existing) {
      throw new ServerNotFoundError(id);
    }

    const data = parsed.data;
    const nextEngine = data.engine ?? existing.engine;
    const nextHost =
      data.host !== undefined ? data.host?.trim() || null : existing.host;
    const nextDatabaseName =
      data.databaseName !== undefined
        ? data.databaseName?.trim() || null
        : existing.databaseName;

    const nextPasswordEncrypted =
      typeof data.password === "string" && data.password.length > 0
        ? encryptSecret(data.password)
        : existing.passwordEncrypted;

    const nextConnectionUriEncrypted =
      typeof data.connectionUri === "string" &&
      data.connectionUri.trim().length > 0
        ? encryptSecret(data.connectionUri.trim())
        : existing.connectionUriEncrypted;

    if (nextEngine === "sqlite") {
      if (!nextConnectionUriEncrypted && !nextDatabaseName && !nextHost) {
        throw new ValidationError(
          "SQLite/libSQL requires a database file path, :memory:, or connection URI"
        );
      }
    } else if (!nextConnectionUriEncrypted && !nextHost) {
      throw new ValidationError("Provide either a connection URI or host");
    }

    const [updated] = await db
      .update(servers)
      .set({
        name: data.name ?? existing.name,
        engine: nextEngine,
        host: nextHost,
        port: data.port !== undefined ? data.port : existing.port,
        username:
          data.username !== undefined
            ? data.username?.trim() || null
            : existing.username,
        passwordEncrypted: nextPasswordEncrypted,
        connectionUriEncrypted: nextConnectionUriEncrypted,
        databaseName: nextDatabaseName,
        sslEnabled:
          data.sslEnabled !== undefined ? data.sslEnabled : existing.sslEnabled,
        isInternalDokploy:
          data.isInternalDokploy !== undefined
            ? data.isInternalDokploy
            : existing.isInternalDokploy,
        readOnly:
          data.readOnly !== undefined ? data.readOnly : existing.readOnly,
        updatedAt: Date.now(),
      })
      .where(eq(servers.id, id))
      .returning();

    const readOnlyDisabled = Boolean(existing.readOnly) && !updated.readOnly;
    recordAuditLog({
      actor: session.username,
      action: readOnlyDisabled ? "server.read_only.disable" : "server.update",
      target: `${updated.name} (${updated.engine})`,
      status: "success",
      ip: getClientIp(request.headers),
      details: readOnlyDisabled
        ? "Read-Only Safe Mode disabled (server is now writable)"
        : updated.readOnly
        ? "Read-Only Safe Mode enabled"
        : "Read-Write",
    });

    return NextResponse.json(
      { server: toPublicServer(updated) },
      { status: 200 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const db = getDb();
    const deleted = await db
      .delete(servers)
      .where(eq(servers.id, id))
      .returning({ id: servers.id, name: servers.name, engine: servers.engine });

    if (deleted.length === 0) {
      throw new ServerNotFoundError(id);
    }

    recordAuditLog({
      actor: session.username,
      action: "server.delete",
      target: `${deleted[0].name} (${deleted[0].engine})`,
      status: "success",
      ip: getClientIp(request.headers),
      details: `Removed server connection ${id}`,
    });

    return NextResponse.json({ ok: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
