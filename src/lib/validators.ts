import { z } from "zod";
import { DB_ENGINES, type DbEngine } from "@/lib/db/schema";

export const DDL_IDENTIFIER_REGEX = /^[a-z][a-z0-9_]{1,40}$/;

export const RESERVED_DB_NAMES = new Set([
  "postgres",
  "template0",
  "template1",
  "mysql",
  "information_schema",
  "performance_schema",
  "sys",
  "admin",
  "local",
  "config",
]);

export const DEFAULT_QUERY_TIMEOUT_MS = 15_000;
export const MIN_QUERY_TIMEOUT_MS = 1_000;
export const MAX_QUERY_TIMEOUT_MS = 60_000;

export const DEFAULT_ROW_LIMIT = 100;
export const MAX_ROW_LIMIT = 1_000;

export class ValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export function validateDdlIdentifier(
  ident: string,
  kind: "database" | "user" | "identifier" = "identifier"
): string {
  if (typeof ident !== "string" || !DDL_IDENTIFIER_REGEX.test(ident)) {
    throw new ValidationError(
      `Invalid ${kind} identifier: must match ${DDL_IDENTIFIER_REGEX.source}`
    );
  }
  if (kind === "database" && RESERVED_DB_NAMES.has(ident)) {
    throw new ValidationError(
      `Invalid database identifier: "${ident}" is a reserved database name`
    );
  }
  return ident;
}

const CONTROL_CHARS_REGEX = /[\x00-\x1f\x7f]/;

export function quoteIdentifier(engine: DbEngine, ident: string): string {
  if (
    typeof ident !== "string" ||
    ident.length === 0 ||
    CONTROL_CHARS_REGEX.test(ident)
  ) {
    throw new ValidationError("Invalid identifier");
  }

  switch (engine) {
    case "postgres":
    case "sqlite":
      return `"${ident.replace(/"/g, '""')}"`;
    case "mariadb":
    case "mysql":
      return `\`${ident.replace(/`/g, "``")}\``;
    case "mongodb":
    case "redis":
      return ident;
  }
}

export function clampRowLimit(limit?: number | null): number {
  if (limit === undefined || limit === null || !Number.isFinite(limit)) {
    return DEFAULT_ROW_LIMIT;
  }
  const intVal = Math.trunc(limit);
  if (intVal < 1) return 1;
  if (intVal > MAX_ROW_LIMIT) return MAX_ROW_LIMIT;
  return intVal;
}

export function clampTimeoutMs(timeoutMs?: number | null): number {
  if (
    timeoutMs === undefined ||
    timeoutMs === null ||
    !Number.isFinite(timeoutMs)
  ) {
    return DEFAULT_QUERY_TIMEOUT_MS;
  }
  const intVal = Math.trunc(timeoutMs);
  if (intVal < MIN_QUERY_TIMEOUT_MS) return MIN_QUERY_TIMEOUT_MS;
  if (intVal > MAX_QUERY_TIMEOUT_MS) return MAX_QUERY_TIMEOUT_MS;
  return intVal;
}

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Username is required").max(200),
  password: z.string().min(1, "Password is required").max(1000),
});

const serverBaseFields = {
  name: z.string().trim().min(1, "Server name is required").max(120),
  engine: z.enum(DB_ENGINES),
  host: z.string().trim().max(255).nullable().optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().trim().max(255).nullable().optional(),
  password: z.string().max(4096).nullable().optional(),
  connectionUri: z.string().trim().max(4096).nullable().optional(),
  databaseName: z.string().trim().max(512).nullable().optional(),
  sslEnabled: z.boolean().optional(),
  isInternalDokploy: z.boolean().optional(),
  readOnly: z.boolean().optional(),
};

export const createServerSchema = z
  .object({
    ...serverBaseFields,
    sslEnabled: z.boolean().optional().default(false),
    isInternalDokploy: z.boolean().optional().default(false),
    readOnly: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    const hasUri = Boolean(data.connectionUri && data.connectionUri.trim());
    const hasHost = Boolean(data.host && data.host.trim());
    const hasDb = Boolean(data.databaseName && data.databaseName.trim());

    if (data.engine === "sqlite") {
      if (!hasUri && !hasDb && !hasHost) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "SQLite/libSQL requires a database file path, :memory:, or connection URI",
          path: ["databaseName"],
        });
      }
      return;
    }

    if (!hasUri && !hasHost) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either a connection URI or host",
        path: ["host"],
      });
    }
  });

export const updateServerSchema = z.object({
  name: serverBaseFields.name.optional(),
  engine: serverBaseFields.engine.optional(),
  host: serverBaseFields.host,
  port: serverBaseFields.port,
  username: serverBaseFields.username,
  password: serverBaseFields.password,
  connectionUri: serverBaseFields.connectionUri,
  databaseName: serverBaseFields.databaseName,
  sslEnabled: serverBaseFields.sslEnabled,
  isInternalDokploy: serverBaseFields.isInternalDokploy,
  readOnly: serverBaseFields.readOnly,
});

export const testConnectionInputSchema = z.object({
  serverId: z.string().trim().min(1).max(128).optional(),
  engine: z.enum(DB_ENGINES),
  host: z.string().trim().max(255).nullable().optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().trim().max(255).nullable().optional(),
  password: z.string().max(4096).nullable().optional(),
  connectionUri: z.string().trim().max(4096).nullable().optional(),
  databaseName: z.string().trim().max(512).nullable().optional(),
  sslEnabled: z.boolean().optional().default(false),
});

export const provisionSchema = z.object({
  projectName: z
    .string()
    .trim()
    .refine(
      (val) => DDL_IDENTIFIER_REGEX.test(val) && !RESERVED_DB_NAMES.has(val),
      {
        message:
          "Project name must match /^[a-z][a-z0-9_]{1,40}$/ and not be a reserved database name",
      }
    ),
});

export const deleteDatabaseSchema = z
  .object({
    databaseName: z
      .string()
      .trim()
      .refine(
        (val) => DDL_IDENTIFIER_REGEX.test(val) && !RESERVED_DB_NAMES.has(val),
        {
          message:
            "Database name must match /^[a-z][a-z0-9_]{1,40}$/ and not be a reserved database name",
        }
      ),
    confirmName: z.string().trim().min(1, "Confirmation name is required"),
  })
  .refine((data) => data.confirmName === data.databaseName, {
    message: "Confirmation name must exactly match the database name",
    path: ["confirmName"],
  });

export const browseDataQuerySchema = z.object({
  database: z.string().optional(),
  schema: z.string().optional(),
  objectName: z.string().min(1, "Object name is required"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce
    .number()
    .int()
    .optional()
    .transform((val) => clampRowLimit(val)),
  sortBy: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  filter: z.string().optional(),
  prefix: z.string().optional(),
  cursor: z.string().optional(),
});

export const executeQuerySchema = z.object({
  database: z.string().optional(),
  query: z.string().min(1, "Query is required").max(500_000),
  timeoutMs: z
    .number()
    .int()
    .optional()
    .transform((val) => clampTimeoutMs(val)),
  limit: z
    .number()
    .int()
    .optional()
    .transform((val) => clampRowLimit(val)),
});

export const insertRecordSchema = z.object({
  database: z.string().optional(),
  schema: z.string().optional(),
  objectName: z.string().min(1, "Object name is required"),
  data: z.record(z.string(), z.unknown()),
});

export const updateRecordSchema = z.object({
  database: z.string().optional(),
  schema: z.string().optional(),
  objectName: z.string().min(1, "Object name is required"),
  primaryKey: z.record(z.string(), z.unknown()),
  data: z.record(z.string(), z.unknown()),
});

export const deleteRecordSchema = z
  .object({
    database: z.string().optional(),
    schema: z.string().optional(),
    objectName: z.string().min(1, "Object name is required"),
    confirmName: z.string().min(1, "Confirmation name is required"),
    primaryKey: z.record(z.string(), z.unknown()),
  })
  .refine((data) => data.confirmName === data.objectName, {
    message: "Confirmation name must exactly match the target object name",
    path: ["confirmName"],
  });

export const createSnippetSchema = z.object({
  serverId: z.string().trim().min(1).max(128).nullable().optional(),
  engine: z.enum(DB_ENGINES),
  title: z.string().trim().min(1, "Title is required").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  queryText: z.string().min(1, "Query text is required").max(100_000),
});
