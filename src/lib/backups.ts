import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";
import {
  getAdapter,
  getServerConfigForAdapter,
  type DatabaseAdapter,
  type ServerConfig,
} from "@/lib/adapters";
import { decryptSecret } from "@/lib/crypto";
import { getDataDir, getDb } from "@/lib/db";
import {
  backupDestinations,
  backupRuns,
  backupSchedules,
  type BackupDestinationRow,
  type BackupRunRow,
} from "@/lib/db/schema";
import { buildCreateTableSql } from "@/lib/ddl";
import { s3DeleteObject, s3GetObject, s3PutObject, type S3Config } from "@/lib/s3";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, quoteIdentifier } from "@/lib/validators";

const MAX_DUMP_TABLES = 200;
const DUMP_PAGE_SIZE = 1000;
const MAX_DUMP_ROWS_PER_TABLE = 10_000;

function sanitizeSqlComment(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

export function formatSqlLiteral(
  value: unknown,
  engine: ServerConfig["engine"]
): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (value instanceof Date) {
    return `'${value.toISOString()}'`;
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const hex = Buffer.from(value).toString("hex");
    if (engine === "postgres") {
      return `'\\x${hex}'::bytea`;
    }
    if (engine === "mysql" || engine === "mariadb") {
      return hex.length > 0 ? `0x${hex}` : "''";
    }
    return `X'${hex}'`;
  }
  const raw =
    typeof value === "object"
      ? JSON.stringify(value, (_k, v) =>
          typeof v === "bigint" ? v.toString() : v
        )
      : String(value);
  const str = raw.replace(/\0/g, "");
  if (engine === "mysql" || engine === "mariadb") {
    const escaped = str
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\x1a/g, "\\Z");
    return `'${escaped}'`;
  }
  return `'${str.replace(/'/g, "''")}'`;
}

function sortObjectsByForeignKeys<
  T extends { schema?: string; name: string },
>(
  objects: T[],
  foreignKeys: Array<{
    fromSchema?: string;
    fromTable: string;
    toSchema?: string;
    toTable: string;
  }>
): T[] {
  if (foreignKeys.length === 0 || objects.length <= 1) {
    return objects;
  }

  const keyFor = (schema: string | undefined, name: string) =>
    schema ? `${schema}.${name}` : name;

  const objByKey = new Map<string, T>();
  for (const obj of objects) {
    objByKey.set(keyFor(obj.schema, obj.name), obj);
    // Fallback lookup by bare table name if schema is omitted on FK
    if (!objByKey.has(obj.name)) {
      objByKey.set(obj.name, obj);
    }
  }

  // Adjacency: parent -> child (parent must come before child)
  const deps = new Map<T, Set<T>>();
  for (const obj of objects) {
    deps.set(obj, new Set());
  }
  for (const fk of foreignKeys) {
    const child =
      objByKey.get(keyFor(fk.fromSchema, fk.fromTable)) ??
      objByKey.get(fk.fromTable);
    const parent =
      objByKey.get(keyFor(fk.toSchema, fk.toTable)) ?? objByKey.get(fk.toTable);
    if (child && parent && child !== parent) {
      deps.get(child)?.add(parent);
    }
  }

  const visited = new Set<T>();
  const visiting = new Set<T>();
  const ordered: T[] = [];

  const visit = (node: T) => {
    if (visited.has(node) || visiting.has(node)) return;
    visiting.add(node);
    for (const parent of deps.get(node) ?? []) {
      visit(parent);
    }
    visiting.delete(node);
    visited.add(node);
    ordered.push(node);
  };

  for (const obj of objects) {
    visit(obj);
  }
  return ordered;
}

async function fetchNativeCreateTableDdl(params: {
  adapter: DatabaseAdapter;
  engine: ServerConfig["engine"];
  databaseName?: string;
  tableName: string;
}): Promise<string | null> {
  const { adapter, engine, databaseName, tableName } = params;
  try {
    if (engine === "sqlite") {
      const escapedName = tableName.replace(/'/g, "''");
      const res = await adapter.executeQuery(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${escapedName}' LIMIT 1`,
        { database: databaseName, timeoutMs: 10_000, limit: 1 }
      );
      const rawSql = res.rows[0]?.sql;
      if (typeof rawSql === "string" && rawSql.trim()) {
        const cleaned = rawSql
          .trim()
          .replace(/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/i, "CREATE TABLE IF NOT EXISTS ");
        return cleaned.endsWith(";") ? cleaned : `${cleaned};`;
      }
    } else if (engine === "mariadb" || engine === "mysql") {
      const quoted = quoteIdentifier(engine, tableName);
      const res = await adapter.executeQuery(`SHOW CREATE TABLE ${quoted}`, {
        database: databaseName,
        timeoutMs: 10_000,
        limit: 1,
      });
      const row = res.rows[0];
      const rawSql = row?.["Create Table"] ?? row?.["CREATE TABLE"];
      if (typeof rawSql === "string" && rawSql.trim()) {
        const cleaned = rawSql
          .trim()
          .replace(/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/i, "CREATE TABLE IF NOT EXISTS ");
        return cleaned.endsWith(";") ? cleaned : `${cleaned};`;
      }
    }
  } catch {
    // Fall back to catalog DDL builder below
  }
  return null;
}

async function fetchAllRowsPaginated(params: {
  adapter: DatabaseAdapter;
  databaseName?: string;
  schema?: string;
  objectName: string;
}): Promise<{
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
}> {
  const { adapter, databaseName, schema, objectName } = params;
  const allRows: Record<string, unknown>[] = [];
  let columns: string[] = [];
  let truncated = false;
  const maxPages = Math.ceil(MAX_DUMP_ROWS_PER_TABLE / DUMP_PAGE_SIZE);

  for (let page = 1; page <= maxPages; page++) {
    const res = await adapter.browseData({
      database: databaseName,
      schema,
      objectName,
      page,
      limit: DUMP_PAGE_SIZE,
    });
    if (columns.length === 0 && res.columns.length > 0) {
      columns = res.columns;
    }
    allRows.push(...res.rows);

    if (res.rows.length < DUMP_PAGE_SIZE) {
      break;
    }
    if (
      res.totalCount !== undefined &&
      allRows.length >= res.totalCount
    ) {
      break;
    }
    if (page === maxPages) {
      truncated = true;
    }
  }

  return { columns, rows: allRows, truncated };
}

export function getLocalBackupsDir(): string {
  const dir = path.join(getDataDir(), "backups");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureDefaultLocalDestination(): BackupDestinationRow {
  const db = getDb();
  const existing = db
    .select()
    .from(backupDestinations)
    .where(eq(backupDestinations.type, "local"))
    .limit(1)
    .all();

  if (existing[0]) {
    return existing[0];
  }

  const now = Date.now();
  const [created] = db
    .insert(backupDestinations)
    .values({
      id: "local-default",
      name: "Local Volume",
      type: "local",
      bucket: null,
      region: null,
      endpoint: null,
      prefix: "backups",
      accessKeyEncrypted: null,
      secretKeyEncrypted: null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all();

  return created;
}

export function resolveS3Config(dest: BackupDestinationRow): S3Config {
  if (dest.type !== "s3") {
    throw new ValidationError("Destination is not an S3 destination");
  }
  if (!dest.bucket || !dest.accessKeyEncrypted || !dest.secretKeyEncrypted) {
    throw new ValidationError("S3 destination is missing bucket or credentials");
  }
  return {
    bucket: dest.bucket,
    region: dest.region || "auto",
    endpoint: dest.endpoint,
    accessKeyId: decryptSecret(dest.accessKeyEncrypted),
    secretAccessKey: decryptSecret(dest.secretKeyEncrypted),
  };
}

export async function generateDatabaseDump(params: {
  adapter: DatabaseAdapter;
  serverConfig: ServerConfig;
  databaseName?: string;
  format: "sql" | "json";
}): Promise<{
  content: string;
  contentType: string;
  tableCount: number;
  rowCount: number;
  truncated: boolean;
}> {
  const { adapter, serverConfig, databaseName, format } = params;
  const effectiveDb = databaseName || serverConfig.databaseName || "default";

  if (format === "sql" && !adapter.capabilities.supportsSqlQuery) {
    throw new ValidationError(
      `SQL dumps are only supported for SQL engines; use JSON format for ${adapter.engine}`
    );
  }

  const objects = await adapter.listObjects(databaseName, {
    count: MAX_DUMP_TABLES,
  });
  const rawDataObjects = objects.filter(
    (o) => o.type === "table" || o.type === "collection"
  );
  let truncated = objects.length >= MAX_DUMP_TABLES;

  // Order tables parent-first using foreign keys when available so restores succeed cleanly
  const foreignKeys = adapter.listForeignKeys
    ? await adapter.listForeignKeys(databaseName).catch(() => [])
    : [];
  const dataObjects = sortObjectsByForeignKeys(rawDataObjects, foreignKeys);

  if (format === "json") {
    const dump: {
      meta: {
        generator: string;
        server: string;
        engine: string;
        database: string;
        exportedAt: string;
        truncated: boolean;
      };
      collections: Record<string, Record<string, unknown>[]>;
    } = {
      meta: {
        generator: "DB Manager",
        server: serverConfig.name,
        engine: serverConfig.engine,
        database: effectiveDb,
        exportedAt: new Date().toISOString(),
        truncated,
      },
      collections: {},
    };

    let totalRows = 0;
    for (const obj of dataObjects) {
      const res = await fetchAllRowsPaginated({
        adapter,
        databaseName,
        schema: obj.schema,
        objectName: obj.name,
      });
      if (res.truncated) truncated = true;
      const key = obj.schema ? `${obj.schema}.${obj.name}` : obj.name;
      dump.collections[key] = res.rows;
      totalRows += res.rows.length;
    }
    dump.meta.truncated = truncated;

    return {
      content: JSON.stringify(
        dump,
        (_k, v) => (typeof v === "bigint" ? v.toString() : v),
        2
      ),
      contentType: "application/json; charset=utf-8",
      tableCount: dataObjects.length,
      rowCount: totalRows,
      truncated,
    };
  }

  // SQL Dump
  const lines: string[] = [
    `-- =============================================================`,
    `-- DB Manager Full Database Backup`,
    `-- Server: ${sanitizeSqlComment(serverConfig.name)} (${serverConfig.engine})`,
    `-- Database: ${sanitizeSqlComment(effectiveDb)}`,
    `-- Exported at: ${new Date().toISOString()}`,
    `-- =============================================================`,
    "",
  ];

  let totalRows = 0;

  for (const obj of dataObjects) {
    lines.push(
      `-- Table: ${sanitizeSqlComment(obj.schema ? `${obj.schema}.${obj.name}` : obj.name)}`
    );

    const nativeDdl = await fetchNativeCreateTableDdl({
      adapter,
      engine: serverConfig.engine,
      databaseName,
      tableName: obj.name,
    });

    if (nativeDdl) {
      lines.push(nativeDdl);
    } else {
      const schema = await adapter
        .getObjectSchema(obj.name, databaseName, obj.schema)
        .catch(() => null);

      if (schema && schema.columns.length > 0) {
        try {
          const createSql = buildCreateTableSql({
            engine: serverConfig.engine,
            tableName: obj.name,
            schema: obj.schema,
            columns: schema.columns.map((c) => ({
              name: c.name,
              type: c.dataType || "TEXT",
              nullable: c.nullable,
              primaryKey: c.isPrimaryKey,
              defaultValue: null,
            })),
          }).replace(/^CREATE TABLE /, "CREATE TABLE IF NOT EXISTS ");
          lines.push(createSql);
        } catch {
          // Fallback comment if table name/type uses non-standard legacy syntax
          lines.push(
            `-- (Skipped CREATE TABLE DDL for ${sanitizeSqlComment(obj.name)})`
          );
        }
      }
    }

    const res = await fetchAllRowsPaginated({
      adapter,
      databaseName,
      schema: obj.schema,
      objectName: obj.name,
    });
    if (res.truncated) {
      truncated = true;
      lines.push(
        `-- WARNING: Table ${sanitizeSqlComment(obj.name)} exceeded ${MAX_DUMP_ROWS_PER_TABLE} rows and was truncated.`
      );
    }

    if (res.rows.length > 0 && res.columns.length > 0) {
      const tableRef =
        obj.schema && serverConfig.engine === "postgres"
          ? `${quoteIdentifier("postgres", obj.schema)}.${quoteIdentifier(
              "postgres",
              obj.name
            )}`
          : quoteIdentifier(serverConfig.engine, obj.name);
      const colList = res.columns
        .map((c) => quoteIdentifier(serverConfig.engine, c))
        .join(", ");

      for (const row of res.rows) {
        const vals = res.columns
          .map((col) => formatSqlLiteral(row[col], serverConfig.engine))
          .join(", ");
        lines.push(`INSERT INTO ${tableRef} (${colList}) VALUES (${vals});`);
      }
      totalRows += res.rows.length;
    }

    lines.push("");
  }

  if (truncated) {
    lines.splice(
      6,
      0,
      `-- WARNING: Dump hit safety cap (${MAX_DUMP_TABLES} tables / ${MAX_DUMP_ROWS_PER_TABLE} rows per table); some data was truncated.`
    );
  }

  return {
    content: lines.join("\n"),
    contentType: "application/sql; charset=utf-8",
    tableCount: dataObjects.length,
    rowCount: totalRows,
    truncated,
  };
}

export async function executeBackupRun(params: {
  serverId: string;
  databaseName: string;
  destinationId: string;
  format: "sql" | "json";
  projectId?: string | null;
  scheduleId?: string | null;
  retentionCount?: number;
}): Promise<BackupRunRow> {
  const db = getDb();
  const [dest] = db
    .select()
    .from(backupDestinations)
    .where(eq(backupDestinations.id, params.destinationId))
    .limit(1)
    .all();

  if (!dest) {
    throw new ValidationError("Backup destination not found");
  }

  const serverConfig = await getServerConfigForAdapter(params.serverId);
  const adapter = getAdapter(serverConfig);
  const now = Date.now();
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const safeDb =
    (params.databaseName || serverConfig.name)
      .split("/")
      .pop()
      ?.replace(/[^a-zA-Z0-9_-]/g, "_") || "database";
  const fileName = `${safeDb}_${stamp}.${params.format}`;
  const runId = crypto.randomUUID();

  try {
    const dump = await generateDatabaseDump({
      adapter,
      serverConfig,
      databaseName: params.databaseName || undefined,
      format: params.format,
    });

    const buffer = Buffer.from(dump.content, "utf8");
    let localPath: string | null = null;
    let s3Key: string | null = null;

    if (dest.type === "local") {
      const backupsDir = getLocalBackupsDir();
      localPath = path.join(backupsDir, fileName);
      const tmpPath = `${localPath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, localPath);
    } else {
      const s3Cfg = resolveS3Config(dest);
      const prefix = (dest.prefix ?? "dbmanager-backups")
        .replace(/^\/+|\/+$/g, "");
      if (prefix.split("/").some((seg) => seg === "..")) {
        throw new ValidationError("Backup prefix cannot contain '..' segments");
      }
      s3Key = prefix ? `${prefix}/${fileName}` : fileName;
      await s3PutObject(s3Cfg, s3Key, buffer, dump.contentType);
    }

    const [run] = db
      .insert(backupRuns)
      .values({
        id: runId,
        scheduleId: params.scheduleId ?? null,
        projectId: params.projectId ?? null,
        serverId: params.serverId,
        databaseName: params.databaseName,
        destinationId: dest.id,
        status: "success",
        format: params.format,
        fileName,
        localPath,
        s3Key,
        sizeBytes: buffer.byteLength,
        errorMessage: null,
        createdAt: now,
      })
      .returning()
      .all();

    if (params.scheduleId) {
      db.update(backupSchedules)
        .set({ lastRunAt: now, lastStatus: "success", updatedAt: now })
        .where(eq(backupSchedules.id, params.scheduleId))
        .run();

      // Prune old backups beyond retentionCount
      if (params.retentionCount && params.retentionCount > 0) {
        const oldRuns = db
          .select()
          .from(backupRuns)
          .where(
            and(
              eq(backupRuns.scheduleId, params.scheduleId),
              eq(backupRuns.status, "success")
            )
          )
          .orderBy(desc(backupRuns.createdAt))
          .all()
          .slice(params.retentionCount);

        for (const old of oldRuns) {
          if (old.localPath && fs.existsSync(old.localPath)) {
            try {
              fs.unlinkSync(old.localPath);
            } catch {
              // ignore unlink error
            }
          }
          if (old.s3Key && dest.type === "s3") {
            try {
              await s3DeleteObject(resolveS3Config(dest), old.s3Key);
            } catch {
              // ignore delete error
            }
          }
          db.delete(backupRuns).where(eq(backupRuns.id, old.id)).run();
        }
      }
    }

    return run;
  } catch (err) {
    const errorMessage = sanitizeErrorMessage(err);
    const [failedRun] = db
      .insert(backupRuns)
      .values({
        id: runId,
        scheduleId: params.scheduleId ?? null,
        projectId: params.projectId ?? null,
        serverId: params.serverId,
        databaseName: params.databaseName,
        destinationId: dest.id,
        status: "error",
        format: params.format,
        fileName,
        localPath: null,
        s3Key: null,
        sizeBytes: 0,
        errorMessage,
        createdAt: now,
      })
      .returning()
      .all();

    if (params.scheduleId) {
      db.update(backupSchedules)
        .set({ lastRunAt: now, lastStatus: "error", updatedAt: now })
        .where(eq(backupSchedules.id, params.scheduleId))
        .run();
    }

    return failedRun;
  } finally {
    await adapter.close().catch(() => {});
  }
}

export async function readBackupRunContent(runId: string): Promise<{
  run: BackupRunRow;
  buffer: Buffer;
  contentType: string;
}> {
  const db = getDb();
  const [run] = db
    .select()
    .from(backupRuns)
    .where(eq(backupRuns.id, runId))
    .limit(1)
    .all();

  if (!run) {
    throw new ValidationError("Backup run not found");
  }

  const contentType =
    run.format === "sql"
      ? "application/sql; charset=utf-8"
      : "application/json; charset=utf-8";

  if (run.localPath) {
    const resolvedDir = fs.realpathSync(path.resolve(getLocalBackupsDir()));
    const rawResolvedFile = path.resolve(run.localPath);
    if (!rawResolvedFile.startsWith(resolvedDir + path.sep)) {
      throw new ValidationError("Invalid backup file path");
    }
    if (!fs.existsSync(rawResolvedFile)) {
      throw new ValidationError("Local backup file no longer exists on disk");
    }
    const realFile = fs.realpathSync(rawResolvedFile);
    if (!realFile.startsWith(resolvedDir + path.sep)) {
      throw new ValidationError("Invalid backup file path");
    }
    return { run, buffer: fs.readFileSync(realFile), contentType };
  }

  if (run.s3Key && run.destinationId) {
    const [dest] = db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.id, run.destinationId))
      .limit(1)
      .all();
    if (!dest) {
      throw new ValidationError("Backup S3 destination no longer exists");
    }
    const buffer = await s3GetObject(resolveS3Config(dest), run.s3Key);
    return { run, buffer, contentType };
  }

  throw new ValidationError("No backup payload available for this run");
}

export async function restoreDatabaseContent(params: {
  adapter: DatabaseAdapter;
  serverConfig: ServerConfig;
  databaseName?: string;
  format: "sql" | "json";
  content: string;
}): Promise<{ executedCount: number; failedCount: number; errors: string[] }> {
  const { adapter, serverConfig, databaseName, format, content } = params;

  if (format === "sql") {
    if (!adapter.capabilities.supportsSqlQuery) {
      throw new ValidationError(
        `SQL restore is not supported for engine "${serverConfig.engine}"`
      );
    }

    // Split top-level statements safely respecting quotes, identifiers, dollar-quotes, and comments
    const isMySqlFamily =
      serverConfig.engine === "mysql" || serverConfig.engine === "mariadb";
    const isPostgres = serverConfig.engine === "postgres";
    const statements: string[] = [];
    let current = "";
    let i = 0;

    while (i < content.length) {
      const ch = content[i];
      const next = content[i + 1];

      // Line comment --
      if (ch === "-" && next === "-") {
        while (i < content.length && content[i] !== "\n") i++;
        continue;
      }
      // MySQL/MariaDB # line comment
      if (isMySqlFamily && ch === "#") {
        while (i < content.length && content[i] !== "\n") i++;
        continue;
      }
      // Block comment /* ... */
      if (ch === "/" && next === "*") {
        // Preserve MySQL executable comments /*! ... */
        if (isMySqlFamily && content[i + 2] === "!") {
          current += "/*!";
          i += 3;
          continue;
        }
        i += 2;
        let depth = 1;
        while (i < content.length && depth > 0) {
          if (isPostgres && content[i] === "/" && content[i + 1] === "*") {
            depth += 1;
            i += 2;
            continue;
          }
          if (content[i] === "*" && content[i + 1] === "/") {
            depth -= 1;
            i += 2;
            continue;
          }
          i += 1;
        }
        continue;
      }
      // PostgreSQL dollar-quoted string $tag$...$tag$
      if (isPostgres && ch === "$") {
        const tagMatch = content.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
        if (tagMatch) {
          const tag = tagMatch[0];
          const closeIdx = content.indexOf(tag, i + tag.length);
          if (closeIdx === -1) {
            current += content.slice(i);
            i = content.length;
          } else {
            current += content.slice(i, closeIdx + tag.length);
            i = closeIdx + tag.length;
          }
          continue;
        }
      }
      // PostgreSQL E'...' / e'...' escape string literal
      if (
        isPostgres &&
        (ch === "E" || ch === "e") &&
        next === "'" &&
        (i === 0 || !/[A-Za-z0-9_$]/.test(content[i - 1]))
      ) {
        current += ch + next;
        i += 2;
        while (i < content.length) {
          if (content[i] === "\\" && i + 1 < content.length) {
            current += content[i] + content[i + 1];
            i += 2;
            continue;
          }
          if (content[i] === "'" && content[i + 1] === "'") {
            current += "''";
            i += 2;
            continue;
          }
          current += content[i];
          if (content[i] === "'") {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      // Single-quoted string literal
      if (ch === "'") {
        current += ch;
        i += 1;
        while (i < content.length) {
          if (content[i] === "'" && content[i + 1] === "'") {
            current += "''";
            i += 2;
            continue;
          }
          if (isMySqlFamily && content[i] === "\\" && i + 1 < content.length) {
            current += content[i] + content[i + 1];
            i += 2;
            continue;
          }
          current += content[i];
          if (content[i] === "'") {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      // Double-quoted identifier
      if (ch === '"') {
        current += ch;
        i += 1;
        while (i < content.length) {
          if (content[i] === '"' && content[i + 1] === '"') {
            current += '""';
            i += 2;
            continue;
          }
          if (isMySqlFamily && content[i] === "\\" && i + 1 < content.length) {
            current += content[i] + content[i + 1];
            i += 2;
            continue;
          }
          current += content[i];
          if (content[i] === '"') {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      // Backtick identifier
      if (ch === "`") {
        current += ch;
        i += 1;
        while (i < content.length) {
          if (content[i] === "`" && content[i + 1] === "`") {
            current += "``";
            i += 2;
            continue;
          }
          current += content[i];
          if (content[i] === "`") {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      // SQLite bracket identifier [...]
      if (serverConfig.engine === "sqlite" && ch === "[") {
        current += ch;
        i += 1;
        while (i < content.length) {
          current += content[i];
          if (content[i] === "]") {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (ch === ";") {
        const trimmed = current.trim();
        if (trimmed) statements.push(trimmed);
        current = "";
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
    }
    if (current.trim()) statements.push(current.trim());

    if (statements.length === 0) {
      throw new ValidationError("No executable SQL statements found in file");
    }

    let executedCount = 0;
    const errors: string[] = [];

    for (const stmt of statements) {
      try {
        await adapter.executeQuery(stmt, {
          database: databaseName,
          timeoutMs: 30_000,
          limit: 100,
        });
        executedCount += 1;
      } catch (err) {
        if (errors.length < 20) {
          errors.push(sanitizeErrorMessage(err));
        }
      }
    }

    return {
      executedCount,
      failedCount: statements.length - executedCount,
      errors,
    };
  }

  // JSON Backup restore
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ValidationError("Invalid JSON backup file");
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("collections" in parsed) ||
    typeof (parsed as { collections: unknown }).collections !== "object"
  ) {
    throw new ValidationError(
      'JSON backup must contain a "collections" object mapping table/collection names to row arrays'
    );
  }

  const collections = (
    parsed as { collections: Record<string, unknown> }
  ).collections;

  let executedCount = 0;
  let totalRows = 0;
  const errors: string[] = [];

  for (const [objKey, rawRows] of Object.entries(collections)) {
    if (!Array.isArray(rawRows)) continue;
    let schema: string | undefined;
    let objectName = objKey;
    if (adapter.capabilities.supportsSchemas) {
      const parts = objKey.split(".");
      if (parts.length === 2) {
        schema = parts[0];
        objectName = parts[1];
      }
    }

    for (const row of rawRows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      totalRows += 1;
      try {
        await adapter.insertRecord(
          { database: databaseName, schema, objectName },
          row as Record<string, unknown>
        );
        executedCount += 1;
      } catch (err) {
        if (errors.length < 20) {
          errors.push(`${objectName}: ${sanitizeErrorMessage(err)}`);
        }
      }
    }
  }

  return {
    executedCount,
    failedCount: totalRows - executedCount,
    errors,
  };
}
