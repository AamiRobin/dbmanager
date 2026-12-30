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
import {
  buildAddColumnSql,
  buildCreateTableSql,
  buildDropTableSql,
} from "@/lib/ddl";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const columnInputSchema = z.object({
  name: z.string().trim().min(1),
  type: z.string().trim().min(1),
  nullable: z.boolean().optional().default(true),
  primaryKey: z.boolean().optional().default(false),
  unique: z.boolean().optional().default(false),
  defaultValue: z.string().nullable().optional(),
});

const ddlRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_table"),
    database: z.string().optional(),
    schema: z.string().optional(),
    tableName: z.string().trim().min(1),
    columns: z.array(columnInputSchema).min(1).max(64),
  }),
  z.object({
    action: z.literal("add_column"),
    database: z.string().optional(),
    schema: z.string().optional(),
    tableName: z.string().trim().min(1),
    column: columnInputSchema,
  }),
  z.object({
    action: z.literal("drop_table"),
    database: z.string().optional(),
    schema: z.string().optional(),
    tableName: z.string().trim().min(1),
    confirmName: z.string().trim().min(1),
  }),
]);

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

    const parsed = ddlRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid DDL payload" },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    const serverConfig = await getServerConfigForAdapter(id);

    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: `ddl.${payload.action}`,
        target: `${serverConfig.name}/${payload.tableName}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    let sqlStatement = "";
    if (payload.action === "create_table") {
      sqlStatement = buildCreateTableSql({
        engine: serverConfig.engine,
        tableName: payload.tableName,
        schema: payload.schema,
        columns: payload.columns,
      });
    } else if (payload.action === "add_column") {
      sqlStatement = buildAddColumnSql({
        engine: serverConfig.engine,
        tableName: payload.tableName,
        schema: payload.schema,
        column: payload.column,
      });
    } else {
      if (payload.confirmName !== payload.tableName) {
        throw new ValidationError(
          "Confirmation name must exactly match the table name"
        );
      }
      sqlStatement = buildDropTableSql({
        engine: serverConfig.engine,
        tableName: payload.tableName,
        schema: payload.schema,
      });
    }

    const adapter = getAdapter(serverConfig);
    try {
      await adapter.executeQuery(sqlStatement, {
        database: payload.database,
        timeoutMs: 15_000,
      });

      recordAuditLog({
        actor: session.username,
        action: `ddl.${payload.action}`,
        target: `${serverConfig.name}/${payload.tableName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: sqlStatement.replace(/\s+/g, " ").slice(0, 240),
      });

      return NextResponse.json(
        { ok: true, sql: sqlStatement, tableName: payload.tableName },
        { status: 200 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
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
