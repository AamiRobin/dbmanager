import fs from "node:fs";
import path from "node:path";
import {
  createClient,
  type Client as LibsqlClient,
  type InValue,
  type ResultSet as LibsqlResultSet,
} from "@libsql/client";
import BetterSqlite3 from "better-sqlite3";
import { getDataDir } from "@/lib/db";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  ValidationError,
  clampRowLimit,
  clampTimeoutMs,
  quoteIdentifier,
} from "@/lib/validators";
import type {
  AdapterCapabilities,
  BrowseDataOptions,
  BrowseDataResult,
  ColumnSchema,
  DatabaseAdapter,
  DatabaseInfo,
  DbEngine,
  ForeignKeySchema,
  IndexSchema,
  ObjectInfo,
  ObjectSchema,
  ProvisionResult,
  QueryResult,
  RecordTarget,
  ServerConfig,
  TestConnectionResult,
} from "./types";

const REMOTE_URL_REGEX = /^(libsql|https?|wss?):\/\//i;

function normalizeSqliteValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) &&
      value >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(value)
      : value.toString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString("base64");
  }
  return value;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = normalizeSqliteValue(v);
  }
  return out;
}

function toBindValue(value: unknown): InValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string" || typeof value === "bigint") {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  return JSON.stringify(value);
}

function libsqlResultToRows(rs: LibsqlResultSet): Record<string, unknown>[] {
  const columns = rs.columns;
  return rs.rows.map((row) => {
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      obj[col] = normalizeSqliteValue(row[i]);
    }
    return obj;
  });
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = "SQLite/libSQL query"
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export class SqliteAdapter implements DatabaseAdapter {
  readonly engine: DbEngine = "sqlite";
  readonly capabilities: AdapterCapabilities = {
    supportsDatabases: false,
    supportsSchemas: false,
    supportsProvisioning: false,
    supportsStructure: true,
    supportsSqlQuery: true,
    supportsJsonQuery: false,
    supportsCommandQuery: false,
    supportsRowCrud: true,
    supportsKeyValue: false,
    queryLanguage: "sql",
    objectLabel: "Table",
  };

  private readonly config: ServerConfig;
  private readonly target: string;
  private readonly isRemote: boolean;
  private localDb: BetterSqlite3.Database | null = null;
  private remoteClient: LibsqlClient | null = null;

  constructor(config: ServerConfig) {
    this.config = config;
    const rawTarget =
      config.connectionUri?.trim() ||
      config.databaseName?.trim() ||
      config.host?.trim() ||
      "";
    this.target = rawTarget;
    this.isRemote = REMOTE_URL_REGEX.test(rawTarget);
  }

  private ensureTarget(): string {
    if (!this.target) {
      throw new ValidationError(
        "SQLite/libSQL requires a file path, :memory:, or connection URI"
      );
    }

    if (this.isRemote) {
      let parsed: URL;
      try {
        parsed = new URL(this.target);
      } catch {
        throw new ValidationError("Invalid remote libSQL connection URL");
      }
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (
        host === "169.254.169.254" ||
        host.startsWith("169.254.") ||
        host.startsWith("fe80:") ||
        host === "metadata.google.internal" ||
        host === "100.100.100.200"
      ) {
        throw new ValidationError(
          "Remote libSQL URL cannot target link-local or cloud metadata hosts"
        );
      }
      return this.target;
    }

    if (this.target === ":memory:") {
      return this.target;
    }

    // Block opening the application's own internal metadata store (app.db and WAL/SHM siblings)
    const normalizedPath = this.target.startsWith("file:")
      ? this.target.replace(/^file:(\/\/)?/, "")
      : this.target;
    let resolvedTarget = path.resolve(normalizedPath);
    try {
      resolvedTarget = fs.realpathSync(/*turbopackIgnore: true*/ resolvedTarget);
    } catch {
      // File may not exist yet; keep path.resolve result
    }

    const dataDir = getDataDir();
    let resolvedAppDb = path.resolve(dataDir, "app.db");
    try {
      resolvedAppDb = fs.realpathSync(/*turbopackIgnore: true*/ resolvedAppDb);
    } catch {
      // Keep resolved path
    }
    const blockedInternalPaths = new Set([
      resolvedAppDb,
      `${resolvedAppDb}-wal`,
      `${resolvedAppDb}-shm`,
      `${resolvedAppDb}-journal`,
    ]);
    if (blockedInternalPaths.has(resolvedTarget)) {
      throw new ValidationError(
        "Access to the internal application metadata database is prohibited"
      );
    }

    const allowedRootsEnv = process.env.SQLITE_ALLOWED_ROOTS?.trim();
    if (allowedRootsEnv) {
      const roots = allowedRootsEnv
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean)
        .map((r) => {
          try {
            return fs.realpathSync(/*turbopackIgnore: true*/ path.resolve(r));
          } catch {
            return path.resolve(r);
          }
        });
      const inAllowedRoot = roots.some(
        (root) =>
          resolvedTarget === root ||
          resolvedTarget.startsWith(root + path.sep)
      );
      if (!inAllowedRoot) {
        throw new ValidationError(
          "SQLite database path is outside the allowed SQLITE_ALLOWED_ROOTS directories"
        );
      }
    }

    return this.target;
  }

  private getLocalDb(timeoutMs = DEFAULT_QUERY_TIMEOUT_MS): BetterSqlite3.Database {
    const target = this.ensureTarget();
    if (!this.localDb) {
      const db =
        target === ":memory:"
          ? new BetterSqlite3(":memory:")
          : new BetterSqlite3(target, {
              fileMustExist: true,
              readonly: Boolean(this.config.readOnly),
            });
      db.pragma(`busy_timeout = ${clampTimeoutMs(timeoutMs)}`);
      if (this.config.readOnly) {
        db.pragma("query_only = ON");
      }
      this.localDb = db;
    } else {
      this.localDb.pragma(`busy_timeout = ${clampTimeoutMs(timeoutMs)}`);
    }
    return this.localDb;
  }

  private getRemoteClient(): LibsqlClient {
    const target = this.ensureTarget();
    if (!this.remoteClient) {
      this.remoteClient = createClient({
        url: target,
        authToken: this.config.password ?? undefined,
      });
    }
    return this.remoteClient;
  }

  private async runRead(
    sql: string,
    params: unknown[] = [],
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS
  ): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
    const bound = params.map(toBindValue);
    if (this.isRemote) {
      const client = this.getRemoteClient();
      const rs = await withTimeout(
        client.execute({ sql, args: bound }),
        timeoutMs
      );
      return {
        columns: [...rs.columns],
        rows: libsqlResultToRows(rs),
      };
    }

    const db = this.getLocalDb(timeoutMs);
    const stmt = db.prepare(sql);
    const rows = (stmt.all(...bound) as Record<string, unknown>[]).map(
      normalizeRow
    );
    const columns = stmt.columns().map((c) => c.name);
    return { columns, rows };
  }

  private async runWrite(
    sql: string,
    params: unknown[] = [],
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS
  ): Promise<{ changes: number; lastInsertRowid: string | number | undefined }> {
    const bound = params.map(toBindValue);
    if (this.isRemote) {
      const client = this.getRemoteClient();
      const rs = await withTimeout(
        client.execute({ sql, args: bound }),
        timeoutMs
      );
      return {
        changes: rs.rowsAffected,
        lastInsertRowid:
          rs.lastInsertRowid !== undefined
            ? typeof rs.lastInsertRowid === "bigint"
              ? rs.lastInsertRowid.toString()
              : rs.lastInsertRowid
            : undefined,
      };
    }

    const db = this.getLocalDb(timeoutMs);
    const info = db.prepare(sql).run(...bound);
    return {
      changes: info.changes,
      lastInsertRowid:
        typeof info.lastInsertRowid === "bigint"
          ? info.lastInsertRowid.toString()
          : info.lastInsertRowid,
    };
  }

  async testConnection(): Promise<TestConnectionResult> {
    const start = performance.now();
    try {
      const res = await this.runRead("SELECT sqlite_version() AS version", [], 10_000);
      const version = res.rows[0]?.version;
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        version: typeof version === "string" ? version : undefined,
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async listDatabases(): Promise<DatabaseInfo[]> {
    const target = this.ensureTarget();
    return [{ name: target, isSystem: false }];
  }

  async provisionProjectDb(): Promise<ProvisionResult> {
    throw new ValidationError(
      "SQLite/libSQL does not support isolated database provisioning"
    );
  }

  async deleteDatabase(): Promise<void> {
    throw new ValidationError(
      "SQLite/libSQL does not support dropping databases"
    );
  }

  async listObjects(
    _database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]> {
    const params: unknown[] = [];
    let searchClause = "";
    if (opts?.search && opts.search.trim()) {
      searchClause = "AND name LIKE ?";
      params.push(`%${opts.search.trim()}%`);
    }

    let limitClause = "";
    if (opts?.count !== undefined) {
      limitClause = "LIMIT ?";
      params.push(clampRowLimit(opts.count));
    }

    const { rows } = await this.runRead(
      `
      SELECT name, type
      FROM sqlite_master
      WHERE type IN ('table', 'view')
        AND name NOT LIKE 'sqlite_%'
        ${searchClause}
      ORDER BY name
      ${limitClause}
      `,
      params
    );

    return rows.map((row) => ({
      name: String(row.name),
      type: row.type === "view" ? "view" : "table",
    }));
  }

  async getObjectSchema(objectName: string): Promise<ObjectSchema> {
    if (!objectName || !objectName.trim()) {
      throw new ValidationError("Object name is required");
    }
    const cleanName = objectName.trim();
    const quoted = quoteIdentifier("sqlite", cleanName);

    const [colRes, idxListRes] = await Promise.all([
      this.runRead(`PRAGMA table_info(${quoted})`),
      this.runRead(`PRAGMA index_list(${quoted})`),
    ]);

    const primaryKeyColumns: string[] = [];
    const pkEntries: Array<{ pk: number; name: string }> = [];

    const columns: ColumnSchema[] = colRes.rows.map((col) => {
      const name = String(col.name);
      const pkOrder = Number(col.pk ?? 0);
      const isPrimaryKey = pkOrder > 0;
      if (isPrimaryKey) {
        pkEntries.push({ pk: pkOrder, name });
      }
      return {
        name,
        dataType: String(col.type || "TEXT"),
        nullable: Number(col.notnull ?? 0) === 0 && !isPrimaryKey,
        isPrimaryKey,
        defaultValue: col.dflt_value != null ? String(col.dflt_value) : null,
      };
    });

    pkEntries.sort((a, b) => a.pk - b.pk);
    for (const entry of pkEntries) {
      primaryKeyColumns.push(entry.name);
    }

    const indexes: IndexSchema[] = await Promise.all(
      idxListRes.rows.map(async (idx) => {
        const indexName = String(idx.name);
        const infoRes = await this.runRead(
          `PRAGMA index_info(${quoteIdentifier("sqlite", indexName)})`
        );
        const sortedCols = [...infoRes.rows].sort(
          (a, b) => Number(a.seqno ?? 0) - Number(b.seqno ?? 0)
        );
        return {
          name: indexName,
          columns: sortedCols.map((c) => String(c.name)),
          unique: Number(idx.unique ?? 0) === 1,
          definition: idx.origin ? `origin=${String(idx.origin)}` : undefined,
        };
      })
    );

    return {
      objectName: cleanName,
      columns,
      indexes,
      primaryKeyColumns,
    };
  }

  async browseData(options: BrowseDataOptions): Promise<BrowseDataResult> {
    if (!options.objectName || !options.objectName.trim()) {
      throw new ValidationError("Table name is required");
    }

    const start = performance.now();
    const limit = clampRowLimit(options.limit);
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const offset = (page - 1) * limit;
    const tableRef = quoteIdentifier("sqlite", options.objectName.trim());

    const infoRes = await this.runRead(`PRAGMA table_info(${tableRef})`);
    const knownColumns = infoRes.rows.map((r) => String(r.name));

    const params: unknown[] = [];
    let whereClause = "";
    if (options.filter && options.filter.trim() && knownColumns.length > 0) {
      const pattern = `%${options.filter.trim()}%`;
      const predicates = knownColumns.map((col) => {
        params.push(pattern);
        return `CAST(${quoteIdentifier("sqlite", col)} AS TEXT) LIKE ?`;
      });
      whereClause = `WHERE (${predicates.join(" OR ")})`;
    }

    let orderClause = "";
    if (options.sortBy && options.sortBy.trim()) {
      const dir = options.sortDir === "desc" ? "DESC" : "ASC";
      orderClause = `ORDER BY ${quoteIdentifier(
        "sqlite",
        options.sortBy.trim()
      )} ${dir}`;
    }

    const [countRes, dataRes] = await Promise.all([
      this.runRead(
        `SELECT COUNT(*) AS total FROM ${tableRef} ${whereClause}`,
        params
      ),
      this.runRead(
        `SELECT * FROM ${tableRef} ${whereClause} ${orderClause} LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);

    const totalCount = Number(countRes.rows[0]?.total ?? 0);
    const columns =
      dataRes.columns.length > 0 ? dataRes.columns : knownColumns;

    return {
      columns,
      rows: dataRes.rows,
      totalCount,
      page,
      limit,
      executionTimeMs: Math.round(performance.now() - start),
    };
  }

  async executeQuery(
    query: string,
    opts?: { database?: string; timeoutMs?: number; limit?: number }
  ): Promise<QueryResult> {
    if (!query || !query.trim()) {
      throw new ValidationError("Query cannot be empty");
    }

    const start = performance.now();
    const timeoutMs = clampTimeoutMs(opts?.timeoutMs);
    const limit = clampRowLimit(opts?.limit);

    if (this.isRemote) {
      const client = this.getRemoteClient();
      const rs = await withTimeout(client.execute(query), timeoutMs);
      const executionTimeMs = Math.round(performance.now() - start);

      if (rs.columns.length === 0) {
        const lastRowId =
          rs.lastInsertRowid !== undefined
            ? typeof rs.lastInsertRowid === "bigint"
              ? rs.lastInsertRowid.toString()
              : rs.lastInsertRowid
            : null;
        return {
          columns: [],
          rows: [],
          rowCount: rs.rowsAffected,
          executionTimeMs,
          truncated: false,
          commandType: "COMMAND",
          message: `Changes: ${rs.rowsAffected}${
            lastRowId !== null ? `, lastInsertRowid: ${lastRowId}` : ""
          }`,
        };
      }

      const allRows = libsqlResultToRows(rs);
      const truncated = allRows.length > limit;
      const rows = truncated ? allRows.slice(0, limit) : allRows;

      return {
        columns: [...rs.columns],
        rows,
        rowCount: rows.length,
        executionTimeMs,
        truncated,
        commandType: "SELECT",
      };
    }

    const db = this.getLocalDb(timeoutMs);
    return withTimeout(
      Promise.resolve().then(() => {
        let stmt: BetterSqlite3.Statement;
        try {
          stmt = db.prepare(query);
        } catch (err) {
          if (
            !this.config.readOnly &&
            err instanceof RangeError &&
            /more than one statement/i.test(err.message)
          ) {
            db.exec(query);
            return {
              columns: [],
              rows: [],
              rowCount: 0,
              executionTimeMs: Math.round(performance.now() - start),
              truncated: false,
              commandType: "SCRIPT",
              message: "Executed multi-statement SQL script",
            };
          }
          throw err;
        }

        if (stmt.reader) {
          const allRows = stmt.all() as Record<string, unknown>[];
          const truncated = allRows.length > limit;
          const rows = (truncated ? allRows.slice(0, limit) : allRows).map(
            normalizeRow
          );
          const stmtCols = stmt.columns().map((c) => c.name);
          const columns =
            stmtCols.length > 0
              ? stmtCols
              : rows.length > 0
              ? Object.keys(rows[0])
              : [];

          return {
            columns,
            rows,
            rowCount: rows.length,
            executionTimeMs: Math.round(performance.now() - start),
            truncated,
            commandType: "SELECT",
          };
        }

        const info = stmt.run();
        const lastRowId =
          typeof info.lastInsertRowid === "bigint"
            ? info.lastInsertRowid.toString()
            : info.lastInsertRowid;

        return {
          columns: [],
          rows: [],
          rowCount: info.changes,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "COMMAND",
          message: `Changes: ${info.changes}, lastInsertRowid: ${lastRowId}`,
        };
      }),
      timeoutMs
    );
  }

  async insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Table name is required");
    }
    const tableRef = quoteIdentifier("sqlite", target.objectName.trim());
    const entries = Object.entries(data);

    if (entries.length === 0) {
      const res = await this.runWrite(`INSERT INTO ${tableRef} DEFAULT VALUES`);
      return res.lastInsertRowid !== undefined
        ? { rowid: res.lastInsertRowid }
        : {};
    }

    const columns = entries
      .map(([col]) => quoteIdentifier("sqlite", col))
      .join(", ");
    const placeholders = entries.map(() => "?").join(", ");
    const values = entries.map(([, val]) => val);

    const res = await this.runWrite(
      `INSERT INTO ${tableRef} (${columns}) VALUES (${placeholders})`,
      values
    );

    if (res.lastInsertRowid !== undefined) {
      return { rowid: res.lastInsertRowid, ...data };
    }
    return { ...data };
  }

  async updateRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Table name is required");
    }
    const pkEntries = Object.entries(primaryKey);
    const dataEntries = Object.entries(data);
    if (pkEntries.length === 0) {
      throw new ValidationError("Primary key is required for update");
    }
    if (dataEntries.length === 0) {
      throw new ValidationError("Update data cannot be empty");
    }

    const tableRef = quoteIdentifier("sqlite", target.objectName.trim());
    const values: unknown[] = [];

    const setClauses = dataEntries.map(([col, val]) => {
      values.push(val);
      return `${quoteIdentifier("sqlite", col)} = ?`;
    });

    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier("sqlite", col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier("sqlite", col)} = ?`;
    });

    await this.runWrite(
      `UPDATE ${tableRef} SET ${setClauses.join(", ")} WHERE ${whereClauses.join(
        " AND "
      )}`,
      values
    );

    return { ...primaryKey, ...data };
  }

  async deleteRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>
  ): Promise<{ deletedCount: number }> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Table name is required");
    }
    const pkEntries = Object.entries(primaryKey);
    if (pkEntries.length === 0) {
      throw new ValidationError("Primary key is required for deletion");
    }

    const tableRef = quoteIdentifier("sqlite", target.objectName.trim());
    const values: unknown[] = [];

    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier("sqlite", col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier("sqlite", col)} = ?`;
    });

    const res = await this.runWrite(
      `DELETE FROM ${tableRef} WHERE ${whereClauses.join(" AND ")}`,
      values
    );

    return { deletedCount: res.changes };
  }

  async listForeignKeys(): Promise<ForeignKeySchema[]> {
    const tables = await this.listObjects();
    const fks: ForeignKeySchema[] = [];

    for (const tbl of tables) {
      if (tbl.type !== "table") continue;
      const quoted = quoteIdentifier("sqlite", tbl.name);
      const res = await this.runRead(`PRAGMA foreign_key_list(${quoted})`);
      for (const row of res.rows) {
        const toTable = String(row.table ?? "");
        const fromColumn = String(row.from ?? "");
        const toColumn = String(row.to ?? "id");
        if (toTable && fromColumn) {
          fks.push({
            fromTable: tbl.name,
            fromColumn,
            toTable,
            toColumn,
            constraintName: `fk_${tbl.name}_${fromColumn}`,
          });
        }
      }
    }

    return fks;
  }

  async close(): Promise<void> {
    if (this.localDb) {
      try {
        this.localDb.close();
      } catch {
        // Ignore already-closed local SQLite handle
      }
      this.localDb = null;
    }
    if (this.remoteClient) {
      try {
        this.remoteClient.close();
      } catch {
        // Ignore already-closed libSQL client
      }
      this.remoteClient = null;
    }
  }
}
