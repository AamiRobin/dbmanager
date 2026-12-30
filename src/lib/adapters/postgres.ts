import crypto from "crypto";
import {
  Pool,
  escapeLiteral,
  type FieldDef,
  type PoolConfig,
  type QueryResult as PgQueryResult,
} from "pg";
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

const SYSTEM_DATABASES = new Set(["postgres", "template0", "template1"]);

function analyzeReadSelectQuery(query: string): {
  canWrapSelect: boolean;
  innerSql: string;
} {
  const len = query.length;
  let i = 0;
  let cleaned = "";
  let lastSemiOriginalIdx = -1;
  let nonWhitespaceAfterSemi = false;

  while (i < len) {
    const ch = query[i];
    const next = i + 1 < len ? query[i + 1] : "";

    // Single-line comment: -- ... \n
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < len && query[i] !== "\n") {
        i++;
      }
      cleaned += " ";
      continue;
    }

    // Block comment (PostgreSQL supports nested /* ... */)
    if (ch === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (query[i] === "/" && query[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (query[i] === "*" && query[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      cleaned += " ";
      continue;
    }

    // PostgreSQL E'...' / e'...' escape string literal
    if (
      (ch === "E" || ch === "e") &&
      next === "'" &&
      (i === 0 || !/[A-Za-z0-9_$]/.test(query[i - 1]))
    ) {
      i += 2;
      while (i < len) {
        if (query[i] === "\\" && i + 1 < len) {
          i += 2;
        } else if (query[i] === "'" && query[i + 1] === "'") {
          i += 2;
        } else if (query[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      if (lastSemiOriginalIdx !== -1) nonWhitespaceAfterSemi = true;
      cleaned += " '' ";
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      i++;
      while (i < len) {
        if (query[i] === "'" && query[i + 1] === "'") {
          i += 2;
        } else if (query[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      if (lastSemiOriginalIdx !== -1) nonWhitespaceAfterSemi = true;
      cleaned += " '' ";
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      i++;
      while (i < len) {
        if (query[i] === '"' && query[i + 1] === '"') {
          i += 2;
        } else if (query[i] === '"') {
          i++;
          break;
        } else {
          i++;
        }
      }
      if (lastSemiOriginalIdx !== -1) nonWhitespaceAfterSemi = true;
      cleaned += ' "" ';
      continue;
    }

    // Dollar-quoted string ($tag$...$tag$)
    if (ch === "$") {
      const rest = query.slice(i);
      const tagMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(rest);
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = query.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          i = endIdx + tag.length;
        } else {
          i = len;
        }
        if (lastSemiOriginalIdx !== -1) nonWhitespaceAfterSemi = true;
        cleaned += " '' ";
        continue;
      }
    }

    if (ch === ";") {
      if (lastSemiOriginalIdx !== -1) {
        return { canWrapSelect: false, innerSql: query };
      }
      lastSemiOriginalIdx = i;
      i++;
      continue;
    }

    if (lastSemiOriginalIdx !== -1 && !/\s/.test(ch)) {
      nonWhitespaceAfterSemi = true;
    }

    cleaned += ch;
    i++;
  }

  if (nonWhitespaceAfterSemi) {
    return { canWrapSelect: false, innerSql: query };
  }

  const trimmedClean = cleaned.trim();
  if (!trimmedClean) {
    return { canWrapSelect: false, innerSql: query };
  }

  const startsAsRead = /^(SELECT|WITH|VALUES)\b/i.test(trimmedClean);
  const hasWritableKeyword =
    /\b(INSERT|UPDATE|DELETE|MERGE|INTO|FOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE))\b/i.test(
      trimmedClean
    );

  if (!startsAsRead || hasWritableKeyword) {
    return { canWrapSelect: false, innerSql: query };
  }

  const innerSql =
    lastSemiOriginalIdx !== -1
      ? `${query.slice(0, lastSemiOriginalIdx)}${query.slice(
          lastSemiOriginalIdx + 1
        )}`.trim()
      : query.trim();

  return { canWrapSelect: true, innerSql };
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

function validateExistingRoleName(username: string): string {
  const trimmed = username.trim();
  if (!trimmed || trimmed.length > 80 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ValidationError("Invalid database role name");
  }
  return trimmed;
}

export class PostgresAdapter implements DatabaseAdapter {
  readonly engine: DbEngine = "postgres";
  readonly capabilities: AdapterCapabilities = {
    supportsDatabases: true,
    supportsSchemas: true,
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
  private readonly pools = new Map<string, Pool>();
  private readonly defaultDatabase: string;

  constructor(config: ServerConfig) {
    this.config = config;
    this.defaultDatabase = this.resolveDefaultDatabase();
  }

  private resolveDefaultDatabase(): string {
    if (this.config.databaseName && this.config.databaseName.trim()) {
      return this.config.databaseName.trim();
    }
    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      try {
        const parsed = new URL(this.config.connectionUri.trim());
        const dbFromPath = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
        if (dbFromPath) return dbFromPath;
      } catch {
        // Ignore URL parse error here; pool creation will surface invalid URI
      }
    }
    return "postgres";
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
      port: port > 0 ? port : 5432,
    };
  }

  private buildPoolConfig(database: string): PoolConfig {
    const ssl = this.config.sslEnabled
      ? { rejectUnauthorized: false }
      : undefined;

    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      const rawUri = this.config.connectionUri.trim();
      let connectionString = rawUri;
      try {
        const parsed = new URL(rawUri);
        parsed.pathname = `/${encodeURIComponent(database)}`;
        connectionString = parsed.toString();
      } catch {
        // Pass raw URI through if URL parsing fails
      }
      return {
        connectionString,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        max: 5,
        ...(ssl ? { ssl } : {}),
      };
    }

    return {
      host: this.config.host?.trim() || "localhost",
      port: this.config.port ?? 5432,
      user: this.config.username ?? undefined,
      password: this.config.password ?? undefined,
      database,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      max: 5,
      ...(ssl ? { ssl } : {}),
    };
  }

  private getPool(database?: string): Pool {
    const targetDb =
      database && database.trim() ? database.trim() : this.defaultDatabase;
    const existing = this.pools.get(targetDb);
    if (existing) {
      return existing;
    }

    const pool = new Pool(this.buildPoolConfig(targetDb));
    pool.on("error", () => {
      // Prevent unhandled error events on idle clients
    });
    this.pools.set(targetDb, pool);
    return pool;
  }

  private async closePool(database: string): Promise<void> {
    const pool = this.pools.get(database);
    if (!pool) return;
    this.pools.delete(database);
    await pool.end().catch(() => {});
  }

  async testConnection(): Promise<TestConnectionResult> {
    const start = performance.now();
    try {
      const pool = this.getPool();
      const result = await pool.query<{ version: string }>(
        "SELECT version() AS version"
      );
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        version: result.rows[0]?.version,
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
    const result = await pool.query<{
      name: string;
      size_bytes: string | number | null;
      owner: string | null;
    }>(`
      SELECT
        d.datname AS name,
        CASE
          WHEN has_database_privilege(d.datname, 'CONNECT')
          THEN pg_database_size(d.datname)
          ELSE NULL
        END AS size_bytes,
        r.rolname AS owner
      FROM pg_database d
      LEFT JOIN pg_roles r ON d.datdba = r.oid
      ORDER BY d.datname
    `);

    return result.rows.map((row) => ({
      name: row.name,
      sizeBytes: row.size_bytes != null ? Number(row.size_bytes) : undefined,
      owner: row.owner ?? undefined,
      isSystem: SYSTEM_DATABASES.has(row.name),
    }));
  }

  async provisionProjectDb(projectName: string): Promise<ProvisionResult> {
    const dbName = validateDdlIdentifier(projectName, "database");
    const username = validateDdlIdentifier(
      makeProvisionedUsername(projectName, 36),
      "user"
    );
    const password = crypto.randomBytes(18).toString("base64url");
    const { host, port } = this.resolveHostPort();

    const adminPool = this.getPool();
    const quotedDb = quoteIdentifier("postgres", dbName);
    const quotedUser = quoteIdentifier("postgres", username);
    const escapedPassword = escapeLiteral(password);

    let userCreated = false;
    let dbCreated = false;

    try {
      await adminPool.query(
        `CREATE USER ${quotedUser} WITH PASSWORD ${escapedPassword}`
      );
      userCreated = true;

      await adminPool.query(
        `CREATE DATABASE ${quotedDb} OWNER ${quotedUser}`
      );
      dbCreated = true;

      await adminPool.query(
        `REVOKE ALL ON DATABASE ${quotedDb} FROM PUBLIC`
      );

      const dbPool = this.getPool(dbName);
      await dbPool.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
      await dbPool.query(`GRANT ALL ON SCHEMA public TO ${quotedUser}`);

      return {
        databaseName: dbName,
        username,
        password,
        connectionUrl: `postgresql://${username}:${encodeURIComponent(
          password
        )}@${formatUrlHost(host)}:${port}/${dbName}`,
        engine: this.engine,
      };
    } catch (error) {
      await this.closePool(dbName);
      if (dbCreated) {
        await adminPool
          .query(`DROP DATABASE IF EXISTS ${quotedDb}`)
          .catch(() => {});
      }
      if (userCreated) {
        await adminPool
          .query(`DROP USER IF EXISTS ${quotedUser}`)
          .catch(() => {});
      }
      throw error;
    }
  }

  async deleteDatabase(databaseName: string): Promise<void> {
    const dbName = validateDdlIdentifier(databaseName, "database");
    const adminDb =
      this.defaultDatabase === dbName ? "postgres" : this.defaultDatabase;
    const adminPool = this.getPool(adminDb);

    await this.closePool(dbName);

    await adminPool.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [dbName]
    );
    await adminPool.query(
      `DROP DATABASE ${quoteIdentifier("postgres", dbName)}`
    );
  }

  async listObjects(
    database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]> {
    const pool = this.getPool(database);
    const params: unknown[] = [];
    const conditions = [
      "t.table_schema NOT IN ('pg_catalog', 'information_schema')",
    ];

    if (opts?.search && opts.search.trim()) {
      params.push(`%${opts.search.trim()}%`);
      conditions.push(
        `(t.table_name ILIKE $${params.length} OR t.table_schema ILIKE $${params.length})`
      );
    }

    let limitClause = "";
    if (opts?.count !== undefined) {
      params.push(clampRowLimit(opts.count));
      limitClause = `LIMIT $${params.length}`;
    }

    const result = await pool.query<{
      schema: string;
      name: string;
      type: "table" | "view";
      row_count_estimate: string | number | null;
    }>(
      `
      SELECT
        t.table_schema AS schema,
        t.table_name AS name,
        CASE WHEN t.table_type = 'VIEW' THEN 'view' ELSE 'table' END AS type,
        s.n_live_tup AS row_count_estimate
      FROM information_schema.tables t
      LEFT JOIN pg_stat_user_tables s
        ON s.schemaname = t.table_schema AND s.relname = t.table_name
      WHERE ${conditions.join(" AND ")}
      ORDER BY t.table_schema, t.table_name
      ${limitClause}
      `,
      params
    );

    return result.rows.map((row) => ({
      schema: row.schema,
      name: row.name,
      type: row.type,
      rowCountEstimate:
        row.row_count_estimate != null
          ? Number(row.row_count_estimate)
          : undefined,
    }));
  }

  async getObjectSchema(
    objectName: string,
    database?: string,
    schema?: string
  ): Promise<ObjectSchema> {
    if (!objectName || !objectName.trim()) {
      throw new ValidationError("Object name is required");
    }
    const targetSchema = schema && schema.trim() ? schema.trim() : "public";
    const pool = this.getPool(database);

    const [colResult, pkResult, idxResult] = await Promise.all([
      pool.query<{
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `
        SELECT
          column_name,
          udt_name AS data_type,
          is_nullable,
          column_default
        FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position
        `,
        [targetSchema, objectName]
      ),
      pool.query<{ column_name: string }>(
        `
        SELECT a.attname AS column_name
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
        WHERE i.indisprimary
          AND n.nspname = $1
          AND c.relname = $2
        ORDER BY array_position(i.indkey, a.attnum)
        `,
        [targetSchema, objectName]
      ),
      pool.query<{
        name: string;
        is_unique: boolean;
        definition: string;
        columns: string[] | null;
      }>(
        `
        SELECT
          ci.relname AS name,
          ix.indisunique AS is_unique,
          pg_get_indexdef(ix.indexrelid) AS definition,
          ARRAY(
            SELECT a.attname
            FROM unnest(ix.indkey) WITH ORDINALITY AS u(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = u.attnum
            ORDER BY u.ord
          ) AS columns
        FROM pg_index ix
        JOIN pg_class ct ON ct.oid = ix.indrelid
        JOIN pg_namespace n ON n.oid = ct.relnamespace
        JOIN pg_class ci ON ci.oid = ix.indexrelid
        WHERE n.nspname = $1 AND ct.relname = $2
        ORDER BY ci.relname
        `,
        [targetSchema, objectName]
      ),
    ]);

    const primaryKeyColumns = pkResult.rows.map((r) => r.column_name);
    const pkSet = new Set(primaryKeyColumns);

    const columns: ColumnSchema[] = colResult.rows.map((col) => ({
      name: col.column_name,
      dataType: col.data_type,
      nullable: col.is_nullable === "YES",
      isPrimaryKey: pkSet.has(col.column_name),
      defaultValue: col.column_default,
    }));

    const indexes: IndexSchema[] = idxResult.rows.map((idx) => ({
      name: idx.name,
      columns: Array.isArray(idx.columns) ? idx.columns : [],
      unique: Boolean(idx.is_unique),
      definition: idx.definition,
    }));

    return {
      objectName,
      schema: targetSchema,
      columns,
      indexes,
      primaryKeyColumns,
    };
  }

  async browseData(options: BrowseDataOptions): Promise<BrowseDataResult> {
    if (!options.objectName || !options.objectName.trim()) {
      throw new ValidationError("Object name is required");
    }

    const start = performance.now();
    const limit = clampRowLimit(options.limit);
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const offset = (page - 1) * limit;
    const schemaName =
      options.schema && options.schema.trim() ? options.schema.trim() : "public";
    const tableRef = `${quoteIdentifier("postgres", schemaName)}.${quoteIdentifier(
      "postgres",
      options.objectName
    )}`;

    const pool = this.getPool(options.database);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query(
        `SET LOCAL statement_timeout = ${DEFAULT_QUERY_TIMEOUT_MS}`
      );

      const colsResult = await client.query<{ column_name: string }>(
        `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position
        `,
        [schemaName, options.objectName]
      );
      const knownColumns = colsResult.rows.map((r) => r.column_name);

      const params: unknown[] = [];
      let whereClause = "";
      if (options.filter && options.filter.trim() && knownColumns.length > 0) {
        params.push(`%${options.filter.trim()}%`);
        const predicates = knownColumns.map(
          (col) => `CAST(${quoteIdentifier("postgres", col)} AS TEXT) ILIKE $1`
        );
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
        orderClause = `ORDER BY ${quoteIdentifier("postgres", sortCol)} ${dir}`;
      }

      const countRes = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM ${tableRef} ${whereClause}`,
        params
      );
      const totalCount = Number(countRes.rows[0]?.total ?? 0);

      const dataParams = [...params, limit, offset];
      const dataRes = await client.query(
        `SELECT * FROM ${tableRef} ${whereClause} ${orderClause} LIMIT $${
          params.length + 1
        } OFFSET $${params.length + 2}`,
        dataParams
      );

      await client.query("COMMIT");

      const columns =
        dataRes.fields.length > 0
          ? dataRes.fields.map((f) => f.name)
          : knownColumns;

      return {
        columns,
        rows: dataRes.rows,
        totalCount,
        page,
        limit,
        executionTimeMs: Math.round(performance.now() - start),
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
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
    const pool = this.getPool(opts?.database);
    const client = await pool.connect();

    let releaseErr: Error | undefined;
    try {
      await client.query("BEGIN");
      if (this.config.readOnly) {
        await client.query("SET TRANSACTION READ ONLY");
      }
      await client.query(`SET LOCAL statement_timeout = ${timeoutMs}`);

      let rawResult: PgQueryResult | PgQueryResult[];
      const { canWrapSelect, innerSql } = analyzeReadSelectQuery(query);
      if (canWrapSelect) {
        rawResult = await client.query(
          `SELECT * FROM (${innerSql}\n) AS _dbm_sub LIMIT ${limit + 1}`
        );
      } else {
        rawResult = await client.query(query);
      }

      await client.query("COMMIT");

      const result = Array.isArray(rawResult)
        ? rawResult[rawResult.length - 1]
        : rawResult;
      const allRows = result?.rows ?? [];
      const truncated = allRows.length > limit;
      const rows = truncated ? allRows.slice(0, limit) : allRows;
      const columns = result?.fields?.map((f: FieldDef) => f.name) ?? [];
      const commandType = result?.command || undefined;
      const rowCount =
        columns.length > 0
          ? rows.length
          : result?.rowCount ?? rows.length;

      return {
        columns,
        rows,
        rowCount,
        executionTimeMs: Math.round(performance.now() - start),
        truncated,
        commandType,
        message:
          columns.length === 0 && result?.rowCount != null
            ? `${commandType ?? "COMMAND"} affected ${result.rowCount} row(s)`
            : undefined,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch((rbErr) => {
        releaseErr = rbErr instanceof Error ? rbErr : new Error(String(rbErr));
      });
      throw error;
    } finally {
      client.release(releaseErr);
    }
  }

  async insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const schemaName =
      target.schema && target.schema.trim() ? target.schema.trim() : "public";
    const tableRef = `${quoteIdentifier("postgres", schemaName)}.${quoteIdentifier(
      "postgres",
      target.objectName
    )}`;

    const entries = Object.entries(data);
    const pool = this.getPool(target.database);

    if (entries.length === 0) {
      const res = await pool.query(
        `INSERT INTO ${tableRef} DEFAULT VALUES RETURNING *`
      );
      return res.rows[0] ?? {};
    }

    const columns = entries
      .map(([col]) => quoteIdentifier("postgres", col))
      .join(", ");
    const placeholders = entries.map((_, idx) => `$${idx + 1}`).join(", ");
    const values = entries.map(([, val]) => val);

    const res = await pool.query(
      `INSERT INTO ${tableRef} (${columns}) VALUES (${placeholders}) RETURNING *`,
      values
    );
    return res.rows[0] ?? {};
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

    const schemaName =
      target.schema && target.schema.trim() ? target.schema.trim() : "public";
    const tableRef = `${quoteIdentifier("postgres", schemaName)}.${quoteIdentifier(
      "postgres",
      target.objectName
    )}`;

    const values: unknown[] = [];
    const setClauses = dataEntries.map(([col, val]) => {
      values.push(val);
      return `${quoteIdentifier("postgres", col)} = $${values.length}`;
    });

    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier("postgres", col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier("postgres", col)} = $${values.length}`;
    });

    const pool = this.getPool(target.database);
    const res = await pool.query(
      `UPDATE ${tableRef} SET ${setClauses.join(", ")} WHERE ${whereClauses.join(
        " AND "
      )} RETURNING *`,
      values
    );
    return res.rows[0] ?? {};
  }

  async deleteRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>
  ): Promise<{ deletedCount: number }> {
    const pkEntries = Object.entries(primaryKey);
    if (pkEntries.length === 0) {
      throw new ValidationError("Primary key is required for deletion");
    }

    const schemaName =
      target.schema && target.schema.trim() ? target.schema.trim() : "public";
    const tableRef = `${quoteIdentifier("postgres", schemaName)}.${quoteIdentifier(
      "postgres",
      target.objectName
    )}`;

    const values: unknown[] = [];
    const whereClauses = pkEntries.map(([col, val]) => {
      if (val === null) {
        return `${quoteIdentifier("postgres", col)} IS NULL`;
      }
      values.push(val);
      return `${quoteIdentifier("postgres", col)} = $${values.length}`;
    });

    const pool = this.getPool(target.database);
    const res = await pool.query(
      `DELETE FROM ${tableRef} WHERE ${whereClauses.join(" AND ")}`,
      values
    );
    return { deletedCount: res.rowCount ?? 0 };
  }

  async listForeignKeys(database?: string): Promise<ForeignKeySchema[]> {
    const pool = this.getPool(database);
    const res = await pool.query<{
      constraint_name: string;
      from_schema: string;
      from_table: string;
      from_column: string;
      to_schema: string;
      to_table: string;
      to_column: string;
    }>(`
      SELECT
        c.conname AS constraint_name,
        fn.nspname AS from_schema,
        fc.relname AS from_table,
        fa.attname AS from_column,
        tn.nspname AS to_schema,
        tc.relname AS to_table,
        ta.attname AS to_column
      FROM pg_constraint c
      JOIN pg_class fc ON fc.oid = c.conrelid
      JOIN pg_namespace fn ON fn.oid = fc.relnamespace
      JOIN pg_class tc ON tc.oid = c.confrelid
      JOIN pg_namespace tn ON tn.oid = tc.relnamespace
      JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY AS cols(from_attnum, to_attnum, ord) ON true
      JOIN pg_attribute fa ON fa.attrelid = c.conrelid AND fa.attnum = cols.from_attnum
      JOIN pg_attribute ta ON ta.attrelid = c.confrelid AND ta.attnum = cols.to_attnum
      WHERE c.contype = 'f'
        AND fn.nspname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY fc.relname, c.conname, cols.ord
    `);

    return res.rows.map((r) => ({
      constraintName: r.constraint_name,
      fromSchema: r.from_schema,
      fromTable: r.from_table,
      fromColumn: r.from_column,
      toSchema: r.to_schema,
      toTable: r.to_table,
      toColumn: r.to_column,
    }));
  }

  async listUsers(): Promise<DbUserInfo[]> {
    const pool = this.getPool();
    const res = await pool.query<{
      rolname: string;
      rolsuper: boolean;
      rolcanlogin: boolean;
    }>(`
      SELECT rolname, rolsuper, rolcanlogin
      FROM pg_roles
      WHERE rolname NOT LIKE 'pg_%'
      ORDER BY rolname
    `);
    return res.rows.map((r) => ({
      username: r.rolname,
      superuser: Boolean(r.rolsuper),
      roles: r.rolcanlogin ? ["LOGIN"] : ["NOLOGIN"],
    }));
  }

  async rotateUserPassword(
    username: string,
    newPassword: string,
    databaseName: string
  ): Promise<{ connectionUrl: string }> {
    const cleanUser = validateExistingRoleName(username);
    const cleanDb = validateDdlIdentifier(databaseName, "database");
    const quotedUser = quoteIdentifier("postgres", cleanUser);
    const escapedPassword = escapeLiteral(newPassword);
    const pool = this.getPool();
    await pool.query(
      `ALTER ROLE ${quotedUser} WITH PASSWORD ${escapedPassword}`
    );
    const { host, port } = this.resolveHostPort();
    return {
      connectionUrl: `postgresql://${encodeURIComponent(
        cleanUser
      )}:${encodeURIComponent(newPassword)}@${formatUrlHost(host)}:${port}/${cleanDb}`,
    };
  }

  async dropUser(username: string): Promise<void> {
    const cleanUser = validateExistingRoleName(username);
    const quotedUser = quoteIdentifier("postgres", cleanUser);
    const pool = this.getPool();
    await pool.query(`DROP ROLE IF EXISTS ${quotedUser}`);
  }

  async close(): Promise<void> {
    const entries = Array.from(this.pools.values());
    this.pools.clear();
    await Promise.allSettled(entries.map((pool) => pool.end()));
  }
}
