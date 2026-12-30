import fs from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export type MetadataDb = BetterSQLite3Database<typeof schema>;

interface CachedDbInstance {
  sqlite: BetterSqlite3.Database;
  db: MetadataDb;
}

const dbCache = new Map<string, CachedDbInstance>();

export function getDataDir(): string {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim() !== "") {
    return process.env.DATA_DIR.trim();
  }
  return process.env.NODE_ENV === "production"
    ? "/app/data"
    : path.join(process.cwd(), ".data");
}

export function getDbPath(): string {
  return path.join(getDataDir(), "app.db");
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  engine TEXT NOT NULL,
  host TEXT,
  port INTEGER,
  username TEXT,
  password_encrypted TEXT,
  connection_uri_encrypted TEXT,
  database_name TEXT,
  ssl_enabled INTEGER NOT NULL DEFAULT 0,
  is_internal_dokploy INTEGER NOT NULL DEFAULT 0,
  read_only INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS query_history (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  database_name TEXT NOT NULL,
  query_text TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  row_count INTEGER,
  status TEXT NOT NULL,
  error_message TEXT,
  executed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_query_history_server_executed
  ON query_history (server_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS saved_snippets (
  id TEXT PRIMARY KEY,
  server_id TEXT REFERENCES servers(id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  query_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  status TEXT NOT NULL,
  ip TEXT,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  environment TEXT NOT NULL DEFAULT 'production',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_databases (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  database_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_encrypted TEXT NOT NULL,
  connection_url_encrypted TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_databases_project
  ON project_databases (project_id);

CREATE INDEX IF NOT EXISTS idx_project_databases_server
  ON project_databases (server_id);

CREATE TABLE IF NOT EXISTS backup_destinations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  bucket TEXT,
  region TEXT,
  endpoint TEXT,
  prefix TEXT,
  access_key_encrypted TEXT,
  secret_key_encrypted TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_schedules (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  database_name TEXT NOT NULL,
  destination_id TEXT NOT NULL REFERENCES backup_destinations(id) ON DELETE CASCADE,
  cron_expression TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'sql',
  retention_count INTEGER NOT NULL DEFAULT 7,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  last_status TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_schedules_server
  ON backup_schedules (server_id);

CREATE TABLE IF NOT EXISTS backup_runs (
  id TEXT PRIMARY KEY,
  schedule_id TEXT REFERENCES backup_schedules(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  database_name TEXT NOT NULL,
  destination_id TEXT REFERENCES backup_destinations(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  format TEXT NOT NULL,
  file_name TEXT NOT NULL,
  local_path TEXT,
  s3_key TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_runs_created
  ON backup_runs (created_at DESC);
`;

function initDbInstance(dbPath: string): CachedDbInstance {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  const sqlite = new BetterSqlite3(dbPath);
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(SCHEMA_SQL);

  // Safe idempotent migration for pre-existing app.db files missing read_only
  const serverCols = sqlite.pragma("table_info(servers)") as Array<{
    name: string;
  }>;
  if (!serverCols.some((c) => c.name === "read_only")) {
    sqlite.exec(
      "ALTER TABLE servers ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0"
    );
  }

  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}

export function getDb(): MetadataDb {
  const dbPath = getDbPath();
  const existing = dbCache.get(dbPath);
  if (existing) {
    return existing.db;
  }

  const created = initDbInstance(dbPath);
  dbCache.set(dbPath, created);
  return created.db;
}

export function getSqliteClient(): BetterSqlite3.Database {
  const dbPath = getDbPath();
  let existing = dbCache.get(dbPath);
  if (!existing) {
    existing = initDbInstance(dbPath);
    dbCache.set(dbPath, existing);
  }
  return existing.sqlite;
}

export function checkpointAndCloseDb(): void {
  for (const instance of dbCache.values()) {
    try {
      instance.sqlite.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      // Ignore checkpoint failures on read-only or already-closed handles
    }
    try {
      instance.sqlite.close();
    } catch {
      // Ignore already-closed connections
    }
  }
  dbCache.clear();
}

export function closeDbForTesting(): void {
  for (const instance of dbCache.values()) {
    try {
      instance.sqlite.close();
    } catch {
      // Ignore already-closed connections during test teardown
    }
  }
  dbCache.clear();
}
