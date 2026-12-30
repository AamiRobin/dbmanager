import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";

export const DB_ENGINES = [
  "postgres",
  "mariadb",
  "mysql",
  "mongodb",
  "redis",
  "sqlite",
] as const;

export type DbEngine = (typeof DB_ENGINES)[number];

export const servers = sqliteTable("servers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  engine: text("engine", { enum: DB_ENGINES }).notNull(),
  host: text("host"),
  port: integer("port"),
  username: text("username"),
  passwordEncrypted: text("password_encrypted"),
  connectionUriEncrypted: text("connection_uri_encrypted"),
  databaseName: text("database_name"),
  sslEnabled: integer("ssl_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  isInternalDokploy: integer("is_internal_dokploy", { mode: "boolean" })
    .notNull()
    .default(false),
  readOnly: integer("read_only", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: integer("created_at", { mode: "number" }).notNull(),
  updatedAt: integer("updated_at", { mode: "number" }).notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  environment: text("environment", {
    enum: ["production", "staging", "development"],
  })
    .notNull()
    .default("production"),
  createdAt: integer("created_at", { mode: "number" }).notNull(),
  updatedAt: integer("updated_at", { mode: "number" }).notNull(),
});

export const projectDatabases = sqliteTable(
  "project_databases",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    engine: text("engine", { enum: DB_ENGINES }).notNull(),
    databaseName: text("database_name").notNull(),
    username: text("username").notNull(),
    passwordEncrypted: text("password_encrypted").notNull(),
    connectionUrlEncrypted: text("connection_url_encrypted").notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
    updatedAt: integer("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("idx_project_databases_project").on(table.projectId),
    index("idx_project_databases_server").on(table.serverId),
  ]
);

export const backupDestinations = sqliteTable("backup_destinations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: ["local", "s3"] }).notNull(),
  bucket: text("bucket"),
  region: text("region"),
  endpoint: text("endpoint"),
  prefix: text("prefix"),
  accessKeyEncrypted: text("access_key_encrypted"),
  secretKeyEncrypted: text("secret_key_encrypted"),
  createdAt: integer("created_at", { mode: "number" }).notNull(),
  updatedAt: integer("updated_at", { mode: "number" }).notNull(),
});

export const backupSchedules = sqliteTable(
  "backup_schedules",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    databaseName: text("database_name").notNull(),
    destinationId: text("destination_id")
      .notNull()
      .references(() => backupDestinations.id, { onDelete: "cascade" }),
    cronExpression: text("cron_expression").notNull(),
    format: text("format", { enum: ["sql", "json"] })
      .notNull()
      .default("sql"),
    retentionCount: integer("retention_count").notNull().default(7),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    lastRunAt: integer("last_run_at", { mode: "number" }),
    lastStatus: text("last_status", { enum: ["success", "error"] }),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
    updatedAt: integer("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [index("idx_backup_schedules_server").on(table.serverId)]
);

export const backupRuns = sqliteTable(
  "backup_runs",
  {
    id: text("id").primaryKey(),
    scheduleId: text("schedule_id").references(() => backupSchedules.id, {
      onDelete: "set null",
    }),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    databaseName: text("database_name").notNull(),
    destinationId: text("destination_id").references(
      () => backupDestinations.id,
      { onDelete: "set null" }
    ),
    status: text("status", { enum: ["success", "error"] }).notNull(),
    format: text("format", { enum: ["sql", "json"] }).notNull(),
    fileName: text("file_name").notNull(),
    localPath: text("local_path"),
    s3Key: text("s3_key"),
    sizeBytes: integer("size_bytes").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
  },
  (table) => [index("idx_backup_runs_created").on(table.createdAt)]
);

export const queryHistory = sqliteTable(
  "query_history",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    databaseName: text("database_name").notNull(),
    queryText: text("query_text").notNull(),
    durationMs: integer("duration_ms").notNull(),
    rowCount: integer("row_count"),
    status: text("status", { enum: ["success", "error"] }).notNull(),
    errorMessage: text("error_message"),
    executedAt: integer("executed_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("idx_query_history_server_executed").on(
      table.serverId,
      table.executedAt
    ),
  ]
);

export const savedSnippets = sqliteTable("saved_snippets", {
  id: text("id").primaryKey(),
  serverId: text("server_id").references(() => servers.id, {
    onDelete: "cascade",
  }),
  engine: text("engine", { enum: DB_ENGINES }).notNull(),
  title: text("title").notNull(),
  description: text("description"),
  queryText: text("query_text").notNull(),
  createdAt: integer("created_at", { mode: "number" }).notNull(),
  updatedAt: integer("updated_at", { mode: "number" }).notNull(),
});

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    target: text("target"),
    status: text("status", {
      enum: ["success", "failure", "blocked"],
    }).notNull(),
    ip: text("ip"),
    details: text("details"),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
  },
  (table) => [index("idx_audit_logs_created").on(table.createdAt)]
);

export type ServerRow = typeof servers.$inferSelect;
export type NewServerRow = typeof servers.$inferInsert;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectDatabaseRow = typeof projectDatabases.$inferSelect;
export type BackupDestinationRow = typeof backupDestinations.$inferSelect;
export type BackupScheduleRow = typeof backupSchedules.$inferSelect;
export type BackupRunRow = typeof backupRuns.$inferSelect;
export type QueryHistoryRow = typeof queryHistory.$inferSelect;
export type NewQueryHistoryRow = typeof queryHistory.$inferInsert;
export type SavedSnippetRow = typeof savedSnippets.$inferSelect;
export type NewSavedSnippetRow = typeof savedSnippets.$inferInsert;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type NewAuditLogRow = typeof auditLogs.$inferInsert;

export interface PublicServer {
  id: string;
  name: string;
  engine: DbEngine;
  host: string | null;
  port: number | null;
  username: string | null;
  hasPassword: boolean;
  hasConnectionUri: boolean;
  databaseName: string | null;
  sslEnabled: boolean;
  isInternalDokploy: boolean;
  readOnly: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PublicProjectDatabase {
  id: string;
  projectId: string;
  serverId: string;
  engine: DbEngine;
  databaseName: string;
  username: string;
  hasPassword: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PublicBackupDestination {
  id: string;
  name: string;
  type: "local" | "s3";
  bucket: string | null;
  region: string | null;
  endpoint: string | null;
  prefix: string | null;
  hasCredentials: boolean;
  createdAt: number;
  updatedAt: number;
}

export function toPublicServer(row: ServerRow): PublicServer {
  return {
    id: row.id,
    name: row.name,
    engine: row.engine,
    host: row.host ?? null,
    port: row.port ?? null,
    username: row.username ?? null,
    hasPassword: Boolean(row.passwordEncrypted),
    hasConnectionUri: Boolean(row.connectionUriEncrypted),
    databaseName: row.databaseName ?? null,
    sslEnabled: Boolean(row.sslEnabled),
    isInternalDokploy: Boolean(row.isInternalDokploy),
    readOnly: Boolean(row.readOnly),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicProjectDatabase(
  row: ProjectDatabaseRow
): PublicProjectDatabase {
  return {
    id: row.id,
    projectId: row.projectId,
    serverId: row.serverId,
    engine: row.engine,
    databaseName: row.databaseName,
    username: row.username,
    hasPassword: Boolean(row.passwordEncrypted),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicBackupDestination(
  row: BackupDestinationRow
): PublicBackupDestination {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    bucket: row.bucket ?? null,
    region: row.region ?? null,
    endpoint: row.endpoint ?? null,
    prefix: row.prefix ?? null,
    hasCredentials: Boolean(row.accessKeyEncrypted && row.secretKeyEncrypted),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
