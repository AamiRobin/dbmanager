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
  browseDataQuerySchema,
  deleteRecordSchema,
  insertRecordSchema,
  updateRecordSchema,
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

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;

    const sp = request.nextUrl.searchParams;
    const rawPage = sp.get("page");
    const rawLimit = sp.get("limit");
    const rawSortDir = sp.get("sortDir");

    const parsed = browseDataQuerySchema.safeParse({
      database: sp.get("database") ?? undefined,
      schema: sp.get("schema") ?? undefined,
      objectName: sp.get("objectName") ?? sp.get("object") ?? "",
      page: rawPage && rawPage.trim() !== "" ? rawPage : undefined,
      limit: rawLimit && rawLimit.trim() !== "" ? rawLimit : undefined,
      sortBy: sp.get("sortBy") ?? undefined,
      sortDir:
        rawSortDir && rawSortDir.trim() !== "" ? rawSortDir : undefined,
      filter: sp.get("filter") ?? undefined,
      prefix: sp.get("prefix") ?? undefined,
      cursor: sp.get("cursor") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid browse data parameters",
        },
        { status: 400 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      const result = await adapter.browseData(parsed.data);
      return NextResponse.json(result, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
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

    const parsed = insertRecordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid insert record payload",
        },
        { status: 400 }
      );
    }

    const { database, schema, objectName, data } = parsed.data;
    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "record.insert",
        target: `${serverConfig.name}/${objectName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);

    try {
      const record = await adapter.insertRecord(
        { database, schema, objectName },
        data
      );
      recordAuditLog({
        actor: session.username,
        action: "record.insert",
        target: `${serverConfig.name}/${objectName}`,
        status: "success",
        ip: getClientIp(request.headers),
      });
      return NextResponse.json({ record }, { status: 201 });
    } finally {
      await adapter.close().catch(() => {});
    }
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

    const parsed = updateRecordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid update record payload",
        },
        { status: 400 }
      );
    }

    const { database, schema, objectName, primaryKey, data } = parsed.data;
    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "record.update",
        target: `${serverConfig.name}/${objectName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);

    try {
      const record = await adapter.updateRecord(
        { database, schema, objectName },
        primaryKey,
        data
      );
      recordAuditLog({
        actor: session.username,
        action: "record.update",
        target: `${serverConfig.name}/${objectName}`,
        status: "success",
        ip: getClientIp(request.headers),
      });
      return NextResponse.json({ record }, { status: 200 });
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

    const parsed = deleteRecordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid delete record payload",
        },
        { status: 400 }
      );
    }

    const { database, schema, objectName, confirmName, primaryKey } =
      parsed.data;

    if (confirmName !== objectName) {
      throw new ValidationError(
        "Confirmation name must exactly match the target object name"
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "record.delete",
        target: `${serverConfig.name}/${objectName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    if (serverConfig.engine === "redis") {
      if (
        typeof primaryKey.key !== "string" ||
        primaryKey.key.length === 0 ||
        primaryKey.key !== objectName ||
        confirmName !== primaryKey.key
      ) {
        throw new ValidationError(
          "For Redis, primaryKey.key must exactly match objectName and confirmName"
        );
      }
    }

    const adapter = getAdapter(serverConfig);

    try {
      const result = await adapter.deleteRecord(
        { database, schema, objectName },
        primaryKey
      );
      recordAuditLog({
        actor: session.username,
        action: "record.delete",
        target: `${serverConfig.name}/${objectName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Deleted ${result.deletedCount} record(s)`,
      });
      return NextResponse.json(result, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
