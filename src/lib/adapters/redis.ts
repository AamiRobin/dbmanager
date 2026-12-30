import Redis, { type RedisOptions } from "ioredis";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  ValidationError,
  clampRowLimit,
  clampTimeoutMs,
} from "@/lib/validators";
import type {
  AdapterCapabilities,
  BrowseDataOptions,
  BrowseDataResult,
  DatabaseAdapter,
  DatabaseInfo,
  DbEngine,
  ObjectInfo,
  ObjectSchema,
  ProvisionResult,
  QueryResult,
  RecordTarget,
  ServerConfig,
  TestConnectionResult,
} from "./types";

const REDIS_DB_COUNT = 16;
const MAX_SCAN_ITERATIONS = 500;
const BLOCKED_COMMANDS = new Set([
  "SHUTDOWN",
  "DEBUG",
  "FLUSHALL",
  "FLUSHDB",
  "CONFIG",
  "MODULE",
  "ACL",
  "SLAVEOF",
  "REPLICAOF",
  "MIGRATE",
  "RESTORE",
  "SCRIPT",
  "EVAL",
  "EVALSHA",
  "BGSAVE",
  "BGREWRITEAOF",
  "SWAPDB",
  "CLIENT",
]);

interface ScanCursorState {
  c: string;
  b: string[];
}

function encodeScanCursor(state: ScanCursorState): string {
  const json = JSON.stringify(state);
  return `v1:${Buffer.from(json, "utf8").toString("base64url")}`;
}

function decodeScanCursor(cursor?: string): {
  c: string;
  b: string[];
  finished: boolean;
} {
  if (!cursor || cursor.trim() === "") {
    return { c: "0", b: [], finished: false };
  }
  const trimmed = cursor.trim();
  if (!trimmed.startsWith("v1:")) {
    return { c: trimmed, b: [], finished: false };
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(trimmed.slice(3), "base64url").toString("utf8")
    ) as Partial<ScanCursorState>;
    const c =
      typeof parsed.c === "string" && parsed.c.length > 0 ? parsed.c : "0";
    const b = Array.isArray(parsed.b)
      ? parsed.b.filter((item): item is string => typeof item === "string")
      : [];
    return { c, b, finished: c === "0" };
  } catch {
    return { c: "0", b: [], finished: false };
  }
}

function parseDbIndex(database?: string | null, fallback = 0): number {
  if (database === undefined || database === null || database.trim() === "") {
    return fallback;
  }
  const trimmed = database.trim();
  const normalized = trimmed.toLowerCase().startsWith("db")
    ? trimmed.slice(2)
    : trimmed;
  if (!/^\d+$/.test(normalized)) {
    throw new ValidationError("Redis database index must be an integer 0..15");
  }
  const idx = Number(normalized);
  if (!Number.isInteger(idx) || idx < 0 || idx >= REDIS_DB_COUNT) {
    throw new ValidationError("Redis database index must be between 0 and 15");
  }
  return idx;
}

function parseKeyspaceInfo(info: string): Map<number, number> {
  const counts = new Map<number, number>();
  for (const rawLine of info.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^db(\d+):keys=(\d+)/);
    if (match) {
      const dbIndex = Number(match[1]);
      const keys = Number(match[2]);
      if (Number.isInteger(dbIndex) && Number.isFinite(keys)) {
        counts.set(dbIndex, keys);
      }
    }
  }
  return counts;
}

function parseRedisVersion(info: string): string | undefined {
  for (const rawLine of info.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("redis_version:")) {
      return line.slice("redis_version:".length).trim();
    }
  }
  return undefined;
}

export function tokenizeRedisCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote !== null) {
      if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === "n") current += "\n";
        else if (next === "r") current += "\r";
        else if (next === "t") current += "\t";
        else current += next;
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    if (ch === "\\" && i + 1 < input.length) {
      current += input[i + 1];
      inToken = true;
      i++;
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (quote !== null) {
    throw new ValidationError("Unterminated quote in Redis command");
  }
  if (inToken) {
    tokens.push(current);
  }
  return tokens;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = "Redis command"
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

export class RedisAdapter implements DatabaseAdapter {
  readonly engine: DbEngine = "redis";
  readonly capabilities: AdapterCapabilities = {
    supportsDatabases: true,
    supportsSchemas: false,
    supportsProvisioning: false,
    supportsStructure: false,
    supportsSqlQuery: false,
    supportsJsonQuery: false,
    supportsCommandQuery: true,
    supportsRowCrud: true,
    supportsKeyValue: true,
    queryLanguage: "redis",
    objectLabel: "Key",
  };

  private readonly config: ServerConfig;
  private client: Redis | null = null;
  private readonly defaultDbIndex: number;

  constructor(config: ServerConfig) {
    this.config = config;
    this.defaultDbIndex = this.resolveDefaultDbIndex();
  }

  private resolveDefaultDbIndex(): number {
    if (this.config.databaseName && this.config.databaseName.trim()) {
      try {
        return parseDbIndex(this.config.databaseName);
      } catch {
        return 0;
      }
    }
    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      try {
        const parsed = new URL(this.config.connectionUri.trim());
        const pathPart = parsed.pathname.replace(/^\//, "");
        if (pathPart) {
          return parseDbIndex(pathPart, 0);
        }
      } catch {
        // Ignore parse failure
      }
    }
    return 0;
  }

  private buildRedisOptions(timeoutMs: number): RedisOptions {
    const base: RedisOptions = {
      connectTimeout: 10_000,
      commandTimeout: clampTimeoutMs(timeoutMs),
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      enableOfflineQueue: true,
    };

    if (this.config.sslEnabled) {
      base.tls = { rejectUnauthorized: false };
    }

    return base;
  }

  private async getClient(
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS
  ): Promise<Redis> {
    if (this.client) {
      return this.client;
    }

    const opts = this.buildRedisOptions(timeoutMs);
    let client: Redis;

    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      const uri = this.config.connectionUri.trim();
      if (/^rediss:\/\//i.test(uri) && !opts.tls) {
        opts.tls = { rejectUnauthorized: false };
      }
      client = new Redis(uri, opts);
    } else {
      client = new Redis({
        ...opts,
        host: this.config.host?.trim() || "localhost",
        port: this.config.port ?? 6379,
        username: this.config.username?.trim() || undefined,
        password: this.config.password ?? undefined,
        db: this.defaultDbIndex,
      });
    }

    client.on("error", () => {
      // Prevent unhandled 'error' events from crashing the process
    });

    try {
      await client.connect();
      this.client = client;
      return client;
    } catch (error) {
      client.disconnect();
      throw error;
    }
  }

  private async scanKeys(
    client: Redis,
    pattern: string,
    targetLimit: number,
    initialCursor = "0",
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS
  ): Promise<{ keys: string[]; nextCursor: string }> {
    const decoded = decodeScanCursor(initialCursor);
    const collected: string[] = [];
    const seen = new Set<string>();

    for (const key of decoded.b) {
      if (!seen.has(key)) {
        seen.add(key);
        collected.push(key);
      }
    }

    let currentCursor = decoded.c;
    let canScan = !decoded.finished;
    let iterations = 0;
    const deadline = Date.now() + timeoutMs;

    while (
      canScan &&
      collected.length < targetLimit &&
      iterations < MAX_SCAN_ITERATIONS &&
      Date.now() < deadline
    ) {
      const [nextCursor, batch] = await client.scan(
        currentCursor,
        "MATCH",
        pattern,
        "COUNT",
        100
      );
      currentCursor = nextCursor;
      iterations++;

      for (const key of batch) {
        if (!seen.has(key)) {
          seen.add(key);
          collected.push(key);
        }
      }

      if (currentCursor === "0") {
        canScan = false;
      }
    }

    const keys = collected.slice(0, targetLimit);
    const leftover = collected.slice(targetLimit);

    return {
      keys,
      nextCursor:
        leftover.length > 0
          ? encodeScanCursor({ c: currentCursor, b: leftover })
          : currentCursor,
    };
  }

  private async readKeyMetadata(
    client: Redis,
    keys: string[]
  ): Promise<Array<{ key: string; type: string; ttl: number }>> {
    if (keys.length === 0) return [];
    const pipeline = client.pipeline();
    for (const key of keys) {
      pipeline.type(key);
      pipeline.ttl(key);
    }
    const results = await pipeline.exec();
    return keys.map((key, idx) => {
      const typeEntry = results?.[idx * 2];
      const ttlEntry = results?.[idx * 2 + 1];
      const keyType =
        typeEntry && !typeEntry[0] && typeof typeEntry[1] === "string"
          ? typeEntry[1]
          : "unknown";
      const ttl =
        ttlEntry && !ttlEntry[0] && typeof ttlEntry[1] === "number"
          ? ttlEntry[1]
          : -1;
      return { key, type: keyType, ttl };
    });
  }

  private async readKeyValue(
    client: Redis,
    key: string,
    keyType: string
  ): Promise<unknown> {
    switch (keyType) {
      case "string":
        return client.get(key);
      case "hash": {
        if (typeof client.hscan === "function") {
          const out: Record<string, string> = {};
          let cursor = "0";
          let count = 0;
          do {
            const [next, items] = await client.hscan(key, cursor, "COUNT", 100);
            for (let i = 0; i < items.length; i += 2) {
              if (count >= 100) break;
              out[items[i]] = items[i + 1] ?? "";
              count += 1;
            }
            cursor = next;
          } while (cursor !== "0" && count < 100);
          return out;
        }
        return client.hgetall(key);
      }
      case "list":
        return client.lrange(key, 0, 99);
      case "set": {
        if (typeof client.sscan === "function") {
          const out: string[] = [];
          let cursor = "0";
          do {
            const [next, members] = await client.sscan(key, cursor, "COUNT", 100);
            for (const m of members) {
              if (out.length >= 100) break;
              out.push(m);
            }
            cursor = next;
          } while (cursor !== "0" && out.length < 100);
          return out;
        }
        return client.smembers(key);
      }
      case "zset": {
        const raw = await client.zrange(key, 0, 99, "WITHSCORES");
        const pairs: Array<{ member: string; score: number }> = [];
        for (let i = 0; i < raw.length; i += 2) {
          pairs.push({
            member: raw[i],
            score: Number(raw[i + 1]),
          });
        }
        return pairs;
      }
      case "stream": {
        if (typeof client.xrange === "function") {
          return client.xrange(key, "-", "+", "COUNT", 100);
        }
        return "[Redis stream]";
      }
      case "none":
        return null;
      default:
        return `[Unsupported Redis type: ${keyType}]`;
    }
  }

  async testConnection(): Promise<TestConnectionResult> {
    const start = performance.now();
    try {
      const client = await this.getClient(10_000);
      await client.ping();
      let version: string | undefined;
      try {
        const serverInfo = await client.info("server");
        version = parseRedisVersion(serverInfo);
      } catch {
        // INFO may be restricted by ACLs; PING already succeeded
      }
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        version,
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
    const client = await this.getClient();
    let keyCounts = new Map<number, number>();
    try {
      const keyspaceInfo = await client.info("keyspace");
      keyCounts = parseKeyspaceInfo(keyspaceInfo);
    } catch {
      // Fallback to 0 key counts if INFO keyspace is restricted
    }

    const dbs: DatabaseInfo[] = [];
    for (let i = 0; i < REDIS_DB_COUNT; i++) {
      dbs.push({
        name: String(i),
        sizeBytes: keyCounts.get(i) ?? 0,
        isSystem: false,
      });
    }
    return dbs;
  }

  async provisionProjectDb(): Promise<ProvisionResult> {
    throw new ValidationError(
      "Redis does not support isolated database provisioning"
    );
  }

  async deleteDatabase(): Promise<void> {
    throw new ValidationError(
      "Redis does not support dropping logical databases"
    );
  }

  async listObjects(
    database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]> {
    const dbIndex = parseDbIndex(database, this.defaultDbIndex);
    const targetLimit = clampRowLimit(opts?.count ?? 100);
    const search = opts?.search?.trim() ?? "";
    const pattern = search
      ? search.includes("*") || search.includes("?")
        ? search
        : `*${search}*`
      : "*";

    const client = await this.getClient();
    await client.select(dbIndex);

    const { keys } = await this.scanKeys(
      client,
      pattern,
      targetLimit,
      opts?.cursor || "0",
      DEFAULT_QUERY_TIMEOUT_MS
    );
    const meta = await this.readKeyMetadata(client, keys);

    return meta.map((item) => ({
      name: item.key,
      type: "key",
      keyType: item.type,
      ttlSeconds: item.ttl,
    }));
  }

  async getObjectSchema(): Promise<ObjectSchema> {
    throw new ValidationError(
      "Structure inspection is not supported for Redis"
    );
  }

  async browseData(options: BrowseDataOptions): Promise<BrowseDataResult> {
    if (!options.objectName || !options.objectName.trim()) {
      throw new ValidationError("Object name or key pattern is required");
    }

    const start = performance.now();
    const dbIndex = parseDbIndex(options.database, this.defaultDbIndex);
    const limit = clampRowLimit(options.limit);
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const client = await this.getClient();
    await client.select(dbIndex);

    const objName = options.objectName.trim();
    const isScanTarget =
      objName === "*" || objName === "__keys__" || objName === "__scan__";

    if (!isScanTarget) {
      const keyType = await client.type(objName);
      if (keyType !== "none") {
        const [ttl, value] = await Promise.all([
          client.ttl(objName),
          this.readKeyValue(client, objName, keyType),
        ]);
        return {
          columns: ["key", "type", "ttl", "value"],
          rows: [{ key: objName, type: keyType, ttl, value }],
          totalCount: 1,
          page: 1,
          limit,
          executionTimeMs: Math.round(performance.now() - start),
        };
      }

      if (!options.prefix?.trim()) {
        return {
          columns: ["key", "type", "ttl", "value"],
          rows: [],
          totalCount: 0,
          page: 1,
          limit,
          executionTimeMs: Math.round(performance.now() - start),
        };
      }
    }

    const prefix = options.prefix?.trim();
    const filter = options.filter?.trim();
    const pattern = prefix
      ? prefix.includes("*") || prefix.includes("?")
        ? prefix
        : `${prefix}*`
      : filter
      ? filter.includes("*") || filter.includes("?")
        ? filter
        : `*${filter}*`
      : "*";

    const { keys, nextCursor } = await this.scanKeys(
      client,
      pattern,
      limit,
      options.cursor || "0",
      DEFAULT_QUERY_TIMEOUT_MS
    );

    const meta = await this.readKeyMetadata(client, keys);
    const rows = await Promise.all(
      meta.map(async (item) => ({
        key: item.key,
        type: item.type,
        ttl: item.ttl,
        value: await this.readKeyValue(client, item.key, item.type),
      }))
    );

    return {
      columns: ["key", "type", "ttl", "value"],
      rows,
      nextCursor: nextCursor !== "0" ? nextCursor : undefined,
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
      throw new ValidationError("Command cannot be empty");
    }

    const start = performance.now();
    const timeoutMs = clampTimeoutMs(opts?.timeoutMs);
    const limit = clampRowLimit(opts?.limit);
    const tokens = tokenizeRedisCommand(query.trim());

    if (tokens.length === 0) {
      throw new ValidationError("Command cannot be empty");
    }

    const cmd = tokens[0].toUpperCase();
    const args = tokens.slice(1);

    if (BLOCKED_COMMANDS.has(cmd)) {
      throw new ValidationError(
        `Command "${cmd}" is blocked for server safety`
      );
    }

    const client = await this.getClient(timeoutMs);

    if (cmd !== "SELECT" && opts?.database !== undefined) {
      const dbIndex = parseDbIndex(opts.database, this.defaultDbIndex);
      await withTimeout(client.select(dbIndex), timeoutMs, "Redis SELECT");
    }

    const rawResult = await withTimeout(
      client.call(cmd, ...args),
      timeoutMs,
      `Redis ${cmd}`
    );

    const executionTimeMs = Math.round(performance.now() - start);

    if (Array.isArray(rawResult)) {
      const truncated = rawResult.length > limit;
      const sliced = truncated ? rawResult.slice(0, limit) : rawResult;
      const rows = sliced.map((val, idx) => ({
        index: idx,
        value: val,
      }));
      return {
        columns: ["index", "value"],
        rows,
        rowCount: rows.length,
        executionTimeMs,
        truncated,
        commandType: cmd,
      };
    }

    if (rawResult !== null && typeof rawResult === "object") {
      const entries = Object.entries(rawResult as Record<string, unknown>);
      const truncated = entries.length > limit;
      const sliced = truncated ? entries.slice(0, limit) : entries;
      const rows = sliced.map(([field, value]) => ({ field, value }));
      return {
        columns: ["field", "value"],
        rows,
        rowCount: rows.length,
        executionTimeMs,
        truncated,
        commandType: cmd,
      };
    }

    return {
      columns: ["result"],
      rows: [{ result: rawResult }],
      rowCount: 1,
      executionTimeMs,
      truncated: false,
      commandType: cmd,
      message: rawResult === null ? "(nil)" : String(rawResult),
    };
  }

  private async upsertKey(
    database: string | undefined,
    key: string,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!key || !key.trim()) {
      throw new ValidationError("Redis key name is required");
    }
    const dbIndex = parseDbIndex(database, this.defaultDbIndex);
    const client = await this.getClient();
    await client.select(dbIndex);

    const keyType =
      typeof data.type === "string" && data.type.trim()
        ? data.type.trim().toLowerCase()
        : "string";

    if (keyType !== "string" && keyType !== "hash") {
      throw new ValidationError(
        `Editing Redis "${keyType}" keys directly is not supported; use the Command Runner (e.g. LPUSH/SADD/ZADD/XADD) to avoid overwriting data.`
      );
    }

    const rawTtl = data.ttl ?? data.ex;
    let ttlSeconds: number | undefined;
    if (rawTtl !== undefined && rawTtl !== null && String(rawTtl).trim() !== "") {
      const parsedTtl = Number(rawTtl);
      if (!Number.isFinite(parsedTtl)) {
        throw new ValidationError("TTL must be a finite integer in seconds (or -1 to persist)");
      }
      ttlSeconds = Math.trunc(parsedTtl);
    }

    const rawValue = "value" in data ? data.value : data;

    if (keyType === "hash") {
      let hashObj: Record<string, unknown> | null = null;
      if (
        typeof rawValue === "object" &&
        rawValue !== null &&
        !Array.isArray(rawValue)
      ) {
        hashObj = rawValue as Record<string, unknown>;
      } else if (typeof rawValue === "string") {
        try {
          const parsed = JSON.parse(rawValue);
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed)
          ) {
            hashObj = parsed as Record<string, unknown>;
          }
        } catch {
          throw new ValidationError("Hash value must be a JSON object");
        }
      }

      if (!hashObj || Object.keys(hashObj).length === 0) {
        throw new ValidationError("Hash value must contain at least one field");
      }

      const flatArgs: string[] = [];
      for (const [field, val] of Object.entries(hashObj)) {
        flatArgs.push(
          field,
          typeof val === "string" ? val : JSON.stringify(val)
        );
      }
      await client.hset(key, ...flatArgs);
      if (ttlSeconds !== undefined && ttlSeconds > 0) {
        await client.expire(key, ttlSeconds);
      } else if (ttlSeconds === -1) {
        await client.persist(key);
      }

      const [finalTtl, finalVal] = await Promise.all([
        client.ttl(key),
        client.hgetall(key),
      ]);
      return { key, type: "hash", ttl: finalTtl, value: finalVal };
    }

    const stringVal =
      rawValue === null || rawValue === undefined
        ? ""
        : typeof rawValue === "string"
        ? rawValue
        : JSON.stringify(rawValue);

    if (ttlSeconds !== undefined && ttlSeconds > 0) {
      await client.set(key, stringVal, "EX", ttlSeconds);
    } else {
      await client.set(key, stringVal);
    }

    const finalTtl = await client.ttl(key);
    return { key, type: "string", ttl: finalTtl, value: stringVal };
  }

  async insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const key =
      typeof data.key === "string" && data.key.trim()
        ? data.key.trim()
        : target.objectName;
    return this.upsertKey(target.database, key, data);
  }

  async updateRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const key =
      typeof primaryKey.key === "string" && primaryKey.key.length > 0
        ? primaryKey.key
        : target.objectName;
    return this.upsertKey(target.database, key, data);
  }

  async deleteRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>
  ): Promise<{ deletedCount: number }> {
    const key =
      typeof primaryKey.key === "string" && primaryKey.key.length > 0
        ? primaryKey.key
        : target.objectName;

    if (!key) {
      throw new ValidationError("Redis key name is required for deletion");
    }

    const dbIndex = parseDbIndex(target.database, this.defaultDbIndex);
    const client = await this.getClient();
    await client.select(dbIndex);

    const deletedCount = await client.del(key);
    return { deletedCount };
  }

  async close(): Promise<void> {
    if (!this.client) return;
    const client = this.client;
    this.client = null;
    if (client.status === "wait" || client.status === "end") {
      client.disconnect();
      return;
    }
    await client.quit().catch(() => {
      client.disconnect();
    });
  }
}
