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
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import {
  ValidationError,
  deleteDatabaseSchema,
  validateDdlIdentifier,
} from "@/lib/validators";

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

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      const databases = await adapter.listDatabases();
      return NextResponse.json({ databases }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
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

    const parsed = deleteDatabaseSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid delete database payload",
        },
        { status: 400 }
      );
    }

    const databaseName = validateDdlIdentifier(
      parsed.data.databaseName,
      "database"
    );
    if (parsed.data.confirmName !== databaseName) {
      throw new ValidationError(
        "Confirmation name must exactly match the database name"
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "db.drop",
        target: `${serverConfig.name}/${databaseName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);

    try {
      await adapter.deleteDatabase(databaseName);
      recordAuditLog({
        actor: session.username,
        action: "db.drop",
        target: `${serverConfig.name}/${databaseName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Dropped database "${databaseName}"`,
      });
      return NextResponse.json({ ok: true, databaseName }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
