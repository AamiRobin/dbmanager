import crypto from "crypto";
import mysql2 from "mysql2";
import mysql, {
  type ConnectionOptions,
  type FieldPacket,
  type Pool,
  type PoolOptions,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  ValidationError,
  clampRowLimit,
  clampTimeoutMs,
  quoteIdentifier,
  validateDdlIdentifier,
} from "@/lib/validators";
import type {
  AdapterCapabilities,
  BrowseDataOptions,
  BrowseDataResult,
  ColumnSchema,
  DatabaseAdapter,
  DatabaseInfo,
  DbEngine,
  DbUserInfo,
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

const SYSTEM_DATABASES = new Set([
  "information_schema",
  "mysql",
  "performance_schema",
  "sys",
]);

function isResultSetHeader(value: unknown): value is ResultSetHeader {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "affectedRows" in value
  );
}

function formatUrlHost(host: string): string {
  const clean = host.trim().replace(/^\[|\]$/g, "");
  return clean.includes(":") ? `[${clean}]` : clean;
}

function makeProvisionedUsername(
  projectName: string,
  maxPrefixLen: number
): string {
  if (projectName.length <= maxPrefixLen) {
    return `${projectName}_usr`;
  }
  const suffix = crypto
    .createHash("sha256")
    .update(projectName)
    .digest("hex")
    .slice(0, 6);
  return `${projectName.slice(0, maxPrefixLen - 7)}_${suffix}_usr`;
}

function validateExistingUsername(username: string): string {
  const trimmed = username.trim();
  if (!trimmed || trimmed.length > 80 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ValidationError("Invalid database username");
  }
  return trimmed;
}

function normalizeMysqlRow(row: RowDataPacket): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(row)) {
    if (Buffer.isBuffer(val)) {
      out[key] = `0x${val.toString("hex")}`;
    } else if (typeof val === "bigint") {
      out[key] = val.toString();
    } else {
      out[key] = val;
    }
  }
  return out;
}

export class MariaDbAdapter implements DatabaseAdapter {
  readonly engine: DbEngine;
  readonly capabilities: AdapterCapabilities = {
    supportsDatabases: true,
    supportsSchemas: false,
    supportsProvisioning: true,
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
  private pool: Pool | null = null;
  private readonly defaultDatabase?: string;

  constructor(config: ServerConfig) {
    this.config = config;
    this.engine = config.engine === "mysql" ? "mysql" : "mariadb";
    this.defaultDatabase = this.resolveDefaultDatabase();
  }

  private resolveDefaultDatabase(): string | undefined {
    if (this.config.databaseName && this.config.databaseName.trim()) {
      return this.config.databaseName.trim();
    }
    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      try {
        const parsed = new URL(this.config.connectionUri.trim());
        const dbFromPath = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
        if (dbFromPath) return dbFromPath;
      } catch {
        // Ignore parse failure here
      }
    }
    return undefined;
  }

  private resolveHostPort(): { host: string; port: number } {
    let host = this.config.host?.trim() || "";
    let port = this.config.port ?? 0;

    if ((!host || !port) && this.config.connectionUri?.trim()) {
      try {
        const parsed = new URL(this.config.connectionUri.trim());
        if (!host && parsed.hostname) {
          host = parsed.hostname;
        }
        if (!port && parsed.port) {
          const parsedPort = Number(parsed.port);
          if (Number.isFinite(parsedPort) && parsedPort > 0) {
            port = parsedPort;
          }
        }
      } catch {
        // Fall through to defaults
      }
    }

    return {
      host: host || "localhost",
      port: port > 0 ? port : 3306,
    };
  }

  private buildConnectionOptions(databaseOverride?: string): ConnectionOptions {
    const ssl = this.config.sslEnabled
      ? { rejectUnauthorized: false }
      : undefined;

    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      let parsed: URL;
      try {
        parsed = new URL(this.config.connectionUri.trim());
      } catch {
        throw new ValidationError("Invalid MariaDB/MySQL connection URI");
      }
      const dbFromUri = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
      const targetDb =
        databaseOverride !== undefined
          ? databaseOverride
          : this.config.databaseName?.trim() || dbFromUri || undefined;

      const sslFromQuery =
        parsed.searchParams.get("ssl") === "true" ||
        parsed.searchParams.get("sslmode")?.toLowerCase() === "require";

      const rawHost = parsed.hostname.replace(/^\[|\]$/g, "");

      return {
        host: rawHost || "localhost",
        port: parsed.port ? Number(parsed.port) : 3306,
        user: parsed.username ? decodeURIComponent(parsed.username) : undefined,
        password: parsed.password
          ? decodeURIComponent(parsed.password)
          : undefined,
        database: targetDb,
        connectTimeout: 10_000,
        supportBigNumbers: true,
        bigNumberStrings: true,
        ...(ssl || sslFromQuery ? { ssl: { rejectUnauthorized: false } } : {}),
      };
    }

    return {
      host: this.config.host?.trim().replace(/^\[|\]$/g, "") || "localhost",
      port: this.config.port ?? 3306,
      user: this.config.username ?? undefined,
      password: this.config.password ?? undefined,
      database: databaseOverride ?? this.defaultDatabase,
      connectTimeout: 10_000,
      supportBigNumbers: true,
      bigNumberStrings: true,
      ...(ssl ? { ssl } : {}),
    };
  }

  private getPool(): Pool {
    if (this.pool) {
      return this.pool;
    }
    const options: PoolOptions = {
      ...this.buildConnectionOptions(),
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0,
    };
    this.pool = mysql.createPool(options);
    if (typeof this.pool.on === "function") {
      this.pool.on("connection", (conn) => {
        if (conn && typeof conn.on === "function") {
          conn.on("error", () => {
            // Prevent unhandled error events on idle pooled connections
          });
        }
      });
    }
    return this.pool;
  }

  private requireDatabase(database?: string): string {
    const targetDb =
      database && database.trim() ? database.trim() : this.defaultDatabase;
    if (!targetDb) {
      throw new ValidationError("Database name is required");
    }
    return targetDb;
  }

  async testConnection(): Promise<TestConnectionResult> {
    const start = performance.now();
    try {
      const pool = this.getPool();
      const [rows] = await pool.query<RowDataPacket[]>({
        sql: "SELECT VERSION() AS version",
        timeout: 10_000,
      });
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        version:
          typeof rows[0]?.version === "string" ? rows[0].version : undefined,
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
    const pool = this.getPool();
    const [rows] = await pool.query<RowDataPacket[]>({
      sql: `
        SELECT
          s.SCHEMA_NAME AS name,
          COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) AS size_bytes
        FROM information_schema.SCHEMATA s
        LEFT JOIN information_schema.TABLES t
          ON t.TABLE_SCHEMA = s.SCHEMA_NAME
        GROUP BY s.SCHEMA_NAME
        ORDER BY s.SCHEMA_NAME
      `,
      timeout: DEFAULT_QUERY_TIMEOUT_MS,
    });

    return rows.map((row) => {
      const name = String(row.name);
      return {
        name,
        sizeBytes: row.size_bytes != null ? Number(row.size_bytes) : undefined,
        isSystem: SYSTEM_DATABASES.has(name.toLowerCase()),
      };
    });
  }

  async provisionProjectDb(projectName: string): Promise<ProvisionResult> {
    const dbName = validateDdlIdentifier(projectName, "database");
    const username = validateDdlIdentifier(
      makeProvisionedUsername(projectName, 27),
      "user"
    );
    const password = crypto.randomBytes(18).toString("base64url");
    const { host, port } = this.resolveHostPort();

    const pool = this.getPool();
    const quotedDb = quoteIdentifier(this.engine, dbName);
    // In MySQL/MariaDB GRANT statements, '_' and '%' are LIKE wildcards in DB names; escape them!
    const escapedGrantDb = dbName
      .replace(/\\/g, "\\\\")
      .replace(/_/g, "\\_")
      .replace(/%/g, "\\%");
    const escapedUser = mysql2.escape(username);
    const escapedPassword = mysql2.escape(password);

    let dbCreated = false;
    let userCreated = false;

    try {
      await pool.query(
        `CREATE DATABASE ${quotedDb} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      dbCreated = true;

      await pool.query(
        `CREATE USER ${escapedUser}@'%' IDENTIFIED BY ${escapedPassword}`
      );
      userCreated = true;

      await pool.query(
        `GRANT ALL PRIVILEGES ON \`${escapedGrantDb}\`.* TO ${escapedUser}@'%'`
      );
      await pool.query("FLUSH PRIVILEGES");

      return {
        databaseName: dbName,
        username,
        password,
        connectionUrl: `mysql://${username}:${encodeURIComponent(
          password
        )}@${formatUrlHost(host)}:${port}/${dbName}`,
        engine: this.engine,
      };
    } catch (error) {
      if (userCreated) {
        await pool
          .query(`DROP USER IF EXISTS ${escapedUser}@'%'`)
          .catch(() => {});
      }
      if (dbCreated) {
        await pool
          .query(`DROP DATABASE IF EXISTS ${quotedDb}`)
          .catch(() => {});
      }
      throw error;
    }
  }

  async deleteDatabase(databaseName: string): Promise<void> {
    const dbName = validateDdlIdentifier(databaseName, "database");
    const pool = this.getPool();
    await pool.query(`DROP DATABASE ${quoteIdentifier(this.engine, dbName)}`);
  }

  async listObjects(
    database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]> {
    const targetDb = this.requireDatabase(database);
    const pool = this.getPool();
    const params: unknown[] = [targetDb];
    let searchClause = "";

    if (opts?.search && opts.search.trim()) {
      searchClause = "AND TABLE_NAME LIKE ?";
      params.push(`%${opts.search.trim()}%`);
    }

    let limitClause = "";
    if (opts?.count !== undefined) {
      limitClause = "LIMIT ?";
      params.push(clampRowLimit(opts.count));
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      {
        sql: `
          SELECT
            TABLE_NAME AS name,
            CASE WHEN TABLE_TYPE = 'VIEW' THEN 'view' ELSE 'table' END AS type,
            TABLE_ROWS AS row_count_estimate
          FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = ?
          ${searchClause}
          ORDER BY TABLE_NAME
          ${limitClause}
        `,
        timeout: DEFAULT_QUERY_TIMEOUT_MS,
      },
      params
    );

    return rows.map((row) => ({
      name: String(row.name),
      type: row.type === "view" ? "view" : "table",
      rowCountEstimate:
        row.row_count_estimate != null
          ? Number(row.row_count_estimate)
          : undefined,
    }));
  }

  async getObjectSchema(
    objectName: string,
    database?: string
  ): Promise<ObjectSchema> {
    if (!objectName || !objectName.trim()) {
      throw new ValidationError("Object name is required");
    }
    const targetDb = this.requireDatabase(database);
    const pool = this.getPool();

    const [[colRows], [idxRows]] = await Promise.all([
      pool.query<RowDataPacket[]>(
        {
          sql: `
            SELECT
              COLUMN_NAME AS column_name,
              COLUMN_TYPE AS data_type,
              IS_NULLABLE AS is_nullable,
              COLUMN_KEY AS column_key,
              COLUMN_DEFAULT AS column_default
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
            ORDER BY ORDINAL_POSITION
          `,
          timeout: DEFAULT_QUERY_TIMEOUT_MS,
        },
        [targetDb, objectName]
      ),
      pool.query<RowDataPacket[]>(
        {
          sql: `
            SELECT
              INDEX_NAME AS index_name,
              COLUMN_NAME AS column_name,
              NON_UNIQUE AS non_unique,
              INDEX_TYPE AS index_type
            FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
            ORDER BY INDEX_NAME, SEQ_IN_INDEX
          `,
          timeout: DEFAULT_QUERY_TIMEOUT_MS,
        },
        [targetDb, objectName]
      ),
    ]);

    const primaryKeyColumns: string[] = [];
    const columns: ColumnSchema[] = colRows.map((col) => {
      const name = String(col.column_name);
      const isPrimaryKey = String(col.column_key) === "PRI";
      if (isPrimaryKey) {
        primaryKeyColumns.push(name);
      }
      return {
        name,
        dataType: String(col.data_type),
        nullable: String(col.is_nullable) === "YES",
        isPrimaryKey,
        defaultValue:
          col.column_default != null ? String(col.column_default) : null,
      };
    });

    const indexMap = new Map<
      string,
      { columns: string[]; unique: boolean; definition?: string }
    >();
    for (const row of idxRows) {
      const indexName = String(row.index_name);
      const colName = String(row.column_name);
      const existing = indexMap.get(indexName);
      if (existing) {
        existing.columns.push(colName);
      } else {
        indexMap.set(indexName, {
          columns: [colName],
          unique: Number(row.non_unique) === 0,
          definition: row.index_type ? String(row.index_type) : undefined,
        });
      }
    }

    const indexes: IndexSchema[] = Array.from(indexMap.entries()).map(
      ([name, info]) => ({
        name,
        columns: info.columns,
        unique: info.unique,
        definition: info.definition,
      })
    );

    const orderedPrimaryKeyColumns =
      indexMap.get("PRIMARY")?.columns ?? primaryKeyColumns;

    return {
      objectName,
      columns,
      indexes,
      primaryKeyColumns: orderedPrimaryKeyColumns,
    };
  }

  async browseData(options: BrowseDataOptions): Promise<BrowseDataResult> {
    if (!options.objectName || !options.objectName.trim()) {
      throw new ValidationError("Object name is required");
    }

    const start = performance.now();
    const targetDb = this.requireDatabase(options.database);
    const limit = clampRowLimit(options.limit);
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const offset = (page - 1) * limit;
    const tableRef = `${quoteIdentifier(this.engine, targetDb)}.${quoteIdentifier(
      this.engine,
      options.objectName
    )}`;

    const pool = this.getPool();
    const [colRows] = await pool.query<RowDataPacket[]>(
      {
        sql: `
          SELECT COLUMN_NAME AS column_name
          FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
          ORDER BY ORDINAL_POSITION
        `,
        timeout: DEFAULT_QUERY_TIMEOUT_MS,
      },
      [targetDb, options.objectName]
    );
    const knownColumns = colRows.map((r) => String(r.column_name));

    const params: unknown[] = [];
    let whereClause = "";
    if (options.filter && options.filter.trim() && knownColumns.length > 0) {
      const pattern = `%${options.filter.trim()}%`;
      const predicates = knownColumns.map((col) => {
        params.push(pattern);
        return `CAST(${quoteIdentifier(this.engine, col)} AS CHAR) LIKE ?`;
      });
      whereClause = `WHERE (${predicates.join(" OR ")})`;
    }

    let orderClause = "";
    if (options.sortBy && options.sortBy.trim()) {
      const sortCol = options.sortBy.trim();
      if (knownColumns.length > 0 && !knownColumns.includes(sortCol)) {
        throw new ValidationError(
          `Unknown sort column "${sortCol}" on table "${options.objectName}"`
        );
      }
      const dir = options.sortDir === "desc" ? "DESC" : "ASC";
      orderClause = `ORDER BY ${quoteIdentifier(this.engine, sortCol)} ${dir}`;
    }

    const [countRows] = await pool.query<RowDataPacket[]>(
      {
        sql: `SELECT COUNT(*) AS total FROM ${tableRef} ${whereClause}`,
        timeout: DEFAULT_QUERY_TIMEOUT_MS,
      },
      params
    );
    const totalCount = Number(countRows[0]?.total ?? 0);

    const [dataRows, fields] = await pool.query<RowDataPacket[]>(
      {
        sql: `SELECT * FROM ${tableRef} ${whereClause} ${orderClause} LIMIT ? OFFSET ?`,
        timeout: DEFAULT_QUERY_TIMEOUT_MS,
      },
      [...params, limit, offset]
    );

    const columns =
      fields && fields.length > 0
        ? fields.map((f: FieldPacket) => f.name)
        : knownColumns;

    return {
      columns,
      rows: dataRows.map(normalizeMysqlRow),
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

    const runOnExecutor = async (
      executor: Pick<Pool, "query">
    ): Promise<QueryResult> => {
      const [rawResult, fields] = await executor.query({
        sql: query,
        timeout: timeoutMs,
      });

      if (isResultSetHeader(rawResult)) {
        return {
          columns: [],
          rows: [],
          rowCount: rawResult.affectedRows ?? 0,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "COMMAND",
          message: `Affected rows: ${rawResult.affectedRows ?? 0}`,
        };
      }

      let resultRows: RowDataPacket[] = [];
      if (Array.isArray(rawResult)) {
        if (rawResult.length > 0 && Array.isArray(rawResult[0])) {
          resultRows = rawResult[0] as RowDataPacket[];
        } else if (
          rawResult.length > 0 &&
          isResultSetHeader(rawResult[0])
        ) {
          const header = rawResult[0] as ResultSetHeader;
          return {
            columns: [],
            rows: [],
            rowCount: header.affectedRows ?? 0,
            executionTimeMs: Math.round(performance.now() - start),
            truncated: false,
            commandType: "COMMAND",
            message: `Affected rows: ${header.affectedRows ?? 0}`,
          };
        } else {
          resultRows = rawResult as RowDataPacket[];
        }
      }

      const truncated = resultRows.length > limit;
      const rows = (truncated ? resultRows.slice(0, limit) : resultRows).map(
        normalizeMysqlRow
      );
      const columns =
        Array.isArray(fields) && fields.length > 0
          ? fields.map((f) => f.name)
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
    };

    if (this.config.readOnly || (opts?.database && opts.database.trim())) {
      const conn = await mysql.createConnection(
        this.buildConnectionOptions(opts?.database?.trim() || undefined)
      );
      try {
        if (this.config.readOnly) {
          await conn.query("START TRANSACTION READ ONLY");
          try {
            const res = await runOnExecutor(conn);
            await conn.query("COMMIT").catch(() => {});
            return res;
          } catch (err) {
            await conn.query("ROLLBACK").catch(() => {});
            throw err;
          }
        }
        return await runOnExecutor(conn);
      } finally {
        await conn.end().catch(() => {});
      }
    }

    return runOnExecutor(this.getPool());
  }

  async insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const targetDb = this.requireDatabase(target.database);
    const tableRef = `${quoteIdentifier(this.engine, targetDb)}.${quoteIdentifier(
      this.engine,
      target.objectName
    )}`;

    const entries = Object.entries(data);
    const pool = this.getPool();

    if (entries.length === 0) {
      const [res] = await pool.query<ResultSetHeader>(
        `INSERT INTO ${tableRef} () VALUES ()`
      );
      return res.insertId ? { insertId: res.insertId } : {};
    }

    const columns = entries
      .map(([col]) => quoteIdentifier(this.engine, col))
      .join(", ");
    const placeholders = entries.map(() => "?").join(", ");
    const values = entries.map(([, val]) => val);

    const [res] = await pool.query<ResultSetHeader>(
      `INSERT INTO ${tableRef} (${columns}) VALUES (${placeholders})`,
      values
    );

    if (res.insertId) {
      return { insertId: res.insertId, ...data };
    }
    return { ...data };
  }

  async updateRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const pkEntries = Object.entries(primaryKey);
    const dataEntries = Object.entries(data);
    if (pkEntries.length === 0) {
      throw new ValidationError("Primary key is required for update");
    }
    if (dataEntries.length === 0) {
      throw new ValidationError("Update data cannot be empty");
    }

    const targetDb = this.requireDatabase(target.database);
    const tableRef = `${quoteIdentifier(this.engine, targetDb)}.${quoteIdentifier(
      this.engine,
      target.objectName
    )}`;

    const values: unknown[] = [];
    const setClauses = dataEntries.map(([col, val]) => {
      values.push(val);
      return `${quoteIdentifier(this.engine, col)} = ?`;
    });

    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier(this.engine, col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier(this.engine, col)} = ?`;
    });

    const pool = this.getPool();
    await pool.query<ResultSetHeader>(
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
    const pkEntries = Object.entries(primaryKey);
    if (pkEntries.length === 0) {
      throw new ValidationError("Primary key is required for deletion");
    }

    const targetDb = this.requireDatabase(target.database);
    const tableRef = `${quoteIdentifier(this.engine, targetDb)}.${quoteIdentifier(
      this.engine,
      target.objectName
    )}`;

    const values: unknown[] = [];
    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier(this.engine, col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier(this.engine, col)} = ?`;
    });

    const pool = this.getPool();
    const [res] = await pool.query<ResultSetHeader>(
      `DELETE FROM ${tableRef} WHERE ${whereClauses.join(" AND ")}`,
      values
    );
    return { deletedCount: res.affectedRows ?? 0 };
  }

  async listForeignKeys(database?: string): Promise<ForeignKeySchema[]> {
    const targetDb = this.requireDatabase(database);
    const pool = this.getPool();
    const [rows] = await pool.query<RowDataPacket[]>({
      sql: `
        SELECT
          CONSTRAINT_NAME AS constraint_name,
          TABLE_NAME AS from_table,
          COLUMN_NAME AS from_column,
          REFERENCED_TABLE_NAME AS to_table,
          REFERENCED_COLUMN_NAME AS to_column
        FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ?
          AND REFERENCED_TABLE_NAME IS NOT NULL
        ORDER BY TABLE_NAME, ORDINAL_POSITION
      `,
      values: [targetDb],
      timeout: DEFAULT_QUERY_TIMEOUT_MS,
    });

    return rows.map((r) => ({
      constraintName: String(r.constraint_name ?? ""),
      fromTable: String(r.from_table),
      fromColumn: String(r.from_column),
      toTable: String(r.to_table),
      toColumn: String(r.to_column),
    }));
  }

  async listUsers(): Promise<DbUserInfo[]> {
    const pool = this.getPool();
    const [rows] = await pool.query<RowDataPacket[]>({
      sql: "SELECT User AS username, Host AS host FROM mysql.user ORDER BY User, Host",
      timeout: DEFAULT_QUERY_TIMEOUT_MS,
    });
    return rows.map((r) => ({
      username: String(r.username ?? ""),
      host: String(r.host ?? "%"),
      superuser: String(r.username ?? "") === "root",
    }));
  }

  async rotateUserPassword(
    username: string,
    newPassword: string,
    databaseName: string
  ): Promise<{ connectionUrl: string }> {
    const cleanUser = validateExistingUsername(username);
    const cleanDb = validateDdlIdentifier(databaseName, "database");
    const escapedUser = mysql2.escape(cleanUser);
    const escapedPassword = mysql2.escape(newPassword);
    const pool = this.getPool();
    await pool.query(
      `ALTER USER ${escapedUser}@'%' IDENTIFIED BY ${escapedPassword}`
    );
    await pool.query("FLUSH PRIVILEGES");
    const { host, port } = this.resolveHostPort();
    return {
      connectionUrl: `mysql://${encodeURIComponent(
        cleanUser
      )}:${encodeURIComponent(newPassword)}@${formatUrlHost(host)}:${port}/${cleanDb}`,
    };
  }

  async dropUser(username: string): Promise<void> {
    const cleanUser = validateExistingUsername(username);
    const escapedUser = mysql2.escape(cleanUser);
    const pool = this.getPool();
    await pool.query(`DROP USER IF EXISTS ${escapedUser}@'%'`);
    await pool.query("FLUSH PRIVILEGES");
  }

  async close(): Promise<void> {
    if (!this.pool) return;
    const pool = this.pool;
    this.pool = null;
    await pool.end().catch(() => {});
  }
}
