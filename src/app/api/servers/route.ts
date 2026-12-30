import crypto from "node:crypto";
import { asc } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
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
import { ValidationError, createServerSchema } from "@/lib/validators";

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
    const rows = await db
      .select()
      .from(servers)
      .orderBy(asc(servers.createdAt));

    return NextResponse.json(
      { servers: rows.map(toPublicServer) },
      { status: 200 }
    );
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

    const parsed = createServerSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid server configuration",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const now = Date.now();
    const id = crypto.randomUUID();

    const passwordEncrypted =
      typeof data.password === "string" && data.password.length > 0
        ? encryptSecret(data.password)
        : null;

    const connectionUriEncrypted =
      typeof data.connectionUri === "string" &&
      data.connectionUri.trim().length > 0
        ? encryptSecret(data.connectionUri.trim())
        : null;

    const db = getDb();
    const [inserted] = await db
      .insert(servers)
      .values({
        id,
        name: data.name,
        engine: data.engine,
        host: data.host?.trim() || null,
        port: data.port ?? null,
        username: data.username?.trim() || null,
        passwordEncrypted,
        connectionUriEncrypted,
        databaseName: data.databaseName?.trim() || null,
        sslEnabled: Boolean(data.sslEnabled),
        isInternalDokploy: Boolean(data.isInternalDokploy),
        readOnly: Boolean(data.readOnly),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    recordAuditLog({
      actor: session.username,
      action: "server.create",
      target: `${inserted.name} (${inserted.engine})`,
      status: "success",
      ip: getClientIp(request.headers),
      details: inserted.readOnly ? "Read-Only Safe Mode enabled" : "Read-Write",
    });

    return NextResponse.json(
      { server: toPublicServer(inserted) },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
