import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import {
  ServerNotFoundError,
  getAdapter,
  type ServerConfig,
} from "@/lib/adapters";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { servers } from "@/lib/db/schema";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, testConnectionInputSchema } from "@/lib/validators";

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

    const parsed = testConnectionInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid test connection payload",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;

    let existingPassword: string | null = null;
    let existingConnectionUri: string | null = null;

    if (data.serverId) {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(servers)
        .where(eq(servers.id, data.serverId))
        .limit(1);

      if (!existing) {
        throw new ServerNotFoundError(data.serverId);
      }

      // Only reuse stored secrets if the target engine, host, and port match the stored server
      // so stored credentials cannot be redirected to an arbitrary host/port.
      const sameEngine = data.engine === existing.engine;
      const incomingHost = data.host?.trim() || null;
      const sameHost = (incomingHost ?? existing.host) === existing.host;
      const incomingPort = data.port ?? null;
      const samePort = (incomingPort ?? existing.port) === existing.port;

      if (sameEngine && sameHost && samePort) {
        existingPassword = existing.passwordEncrypted
          ? decryptSecret(existing.passwordEncrypted)
          : null;
        existingConnectionUri = existing.connectionUriEncrypted
          ? decryptSecret(existing.connectionUriEncrypted)
          : null;
      }
    }

    const resolvedPassword =
      typeof data.password === "string" && data.password.length > 0
        ? data.password
        : existingPassword;

    const resolvedConnectionUri =
      typeof data.connectionUri === "string" &&
      data.connectionUri.trim().length > 0
        ? data.connectionUri.trim()
        : existingConnectionUri;

    const serverConfig: ServerConfig = {
      id: data.serverId ?? "ephemeral-test",
      name: "Connection Test",
      engine: data.engine,
      host: data.host?.trim() || null,
      port: data.port ?? null,
      username: data.username?.trim() || null,
      password: resolvedPassword,
      connectionUri: resolvedConnectionUri,
      databaseName: data.databaseName?.trim() || null,
      sslEnabled: Boolean(data.sslEnabled),
    };

    const adapter = getAdapter(serverConfig);
    try {
      const result = await adapter.testConnection();
      return NextResponse.json(
        result.error
          ? { ...result, error: sanitizeErrorMessage(result.error) }
          : result,
        { status: 200 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
