import crypto from "node:crypto";
import {
  MongoClient,
  ObjectId,
  type Document,
  type Filter,
  type MongoClientOptions,
  type Sort,
} from "mongodb";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  ValidationError,
  clampRowLimit,
  clampTimeoutMs,
  validateDdlIdentifier,
} from "@/lib/validators";
import type {
  AdapterCapabilities,
  BrowseDataOptions,
  BrowseDataResult,
  DatabaseAdapter,
  DatabaseInfo,
  DbEngine,
  DbUserInfo,
  ObjectInfo,
  ObjectSchema,
  ProvisionResult,
  QueryResult,
  RecordTarget,
  ServerConfig,
  TestConnectionResult,
} from "./types";

const SYSTEM_DATABASES = new Set(["admin", "local", "config"]);
const HEX_24_REGEX = /^[0-9a-fA-F]{24}$/;

const SUPPORTED_OPERATIONS = new Set([
  "find",
  "aggregate",
  "countDocuments",
  "insertOne",
  "updateOne",
  "deleteOne",
]);

interface MongoCommandPayload {
  collection: string;
  operation:
    | "find"
    | "aggregate"
    | "countDocuments"
    | "insertOne"
    | "updateOne"
    | "deleteOne";
  filter?: Record<string, unknown>;
  pipeline?: Record<string, unknown>[];
  document?: Record<string, unknown>;
  update?: Record<string, unknown>;
  projection?: Record<string, unknown>;
  sort?: Record<string, unknown>;
  limit?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toMongoIdIfValid(value: unknown): unknown {
  if (
    typeof value === "string" &&
    HEX_24_REGEX.test(value) &&
    ObjectId.isValid(value)
  ) {
    return new ObjectId(value);
  }
  return value;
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

function validateExistingMongoUsername(username: string): string {
  const trimmed = username.trim();
  if (!trimmed || trimmed.length > 80 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ValidationError("Invalid MongoDB username");
  }
  return trimmed;
}

function convertIdCondition(val: unknown): unknown {
  if (typeof val === "string") {
    return toMongoIdIfValid(val);
  }
  if (Array.isArray(val)) {
    return val.map((item) => toMongoIdIfValid(item));
  }
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [op, opVal] of Object.entries(val as Record<string, unknown>)) {
      if (op === "$in" || op === "$nin") {
        out[op] = Array.isArray(opVal)
          ? opVal.map((item) => toMongoIdIfValid(item))
          : opVal;
      } else if (op === "$eq" || op === "$ne") {
        out[op] = toMongoIdIfValid(opVal);
      } else {
        out[op] = opVal;
      }
    }
    return out;
  }
  return val;
}

function convertFilterIds(
  filter: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(filter)) {
    if (k === "_id") {
      out[k] = convertIdCondition(v);
    } else if ((k === "$and" || k === "$or" || k === "$nor") && Array.isArray(v)) {
      out[k] = v.map((branch) =>
        branch && typeof branch === "object" && !Array.isArray(branch)
          ? convertFilterIds(branch as Record<string, unknown>)
          : branch
      );
    } else {
      out[k] = v;
    }
  }
  return out;
}

function serializeMongoValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value instanceof ObjectId) {
    return value.toHexString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString("base64");
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeMongoValue(item));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const bsonType = typeof obj._bsontype === "string" ? obj._bsontype : null;
    if (bsonType === "ObjectId" && typeof obj.toHexString === "function") {
      return (obj.toHexString as () => string)();
    }
    if (
      bsonType === "Decimal128" ||
      bsonType === "Long" ||
      bsonType === "Timestamp" ||
      bsonType === "UUID" ||
      bsonType === "BSONRegExp"
    ) {
      return typeof obj.toString === "function" ? String(obj.toString()) : String(obj);
    }
    if (bsonType === "Binary") {
      const buf = obj.buffer;
      if (Buffer.isBuffer(buf) || buf instanceof Uint8Array) {
        return Buffer.from(buf).toString("base64");
      }
      return typeof obj.toString === "function"
        ? String((obj.toString as (enc?: string) => string)("base64"))
        : "";
    }
    if (bsonType === "Int32" || bsonType === "Double") {
      return typeof obj.valueOf === "function" ? obj.valueOf() : Number(obj.value);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = serializeMongoValue(v);
    }
    return out;
  }
  return value;
}

function serializeDocument(doc: Document): Record<string, unknown> {
  return serializeMongoValue(doc) as Record<string, unknown>;
}

function extractColumns(rows: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];

  for (const row of rows) {
    if ("_id" in row && !seen.has("_id")) {
      seen.add("_id");
      cols.push("_id");
    }
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        cols.push(key);
      }
    }
  }
  return cols;
}

function isMongoAuthError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { code?: unknown; codeName?: unknown; message?: unknown };
  if (err.code === 13 || err.codeName === "Unauthorized") {
    return true;
  }
  if (typeof err.message === "string") {
    return /unauthorized|not authorized|requires authentication/i.test(
      err.message
    );
  }
  return false;
}

export class MongoAdapter implements DatabaseAdapter {
  readonly engine: DbEngine = "mongodb";
  readonly capabilities: AdapterCapabilities = {
    supportsDatabases: true,
    supportsSchemas: false,
    supportsProvisioning: true,
    supportsStructure: false,
    supportsSqlQuery: false,
    supportsJsonQuery: true,
    supportsCommandQuery: false,
    supportsRowCrud: true,
    supportsKeyValue: false,
    queryLanguage: "json",
    objectLabel: "Collection",
  };

  private readonly config: ServerConfig;
  private client: MongoClient | null = null;
  private connectPromise: Promise<MongoClient> | null = null;
  private readonly defaultDatabase?: string;

  constructor(config: ServerConfig) {
    this.config = config;
    this.defaultDatabase = this.resolveDefaultDatabase();
  }

  private resolveDefaultDatabase(): string | undefined {
    if (this.config.databaseName && this.config.databaseName.trim()) {
      return this.config.databaseName.trim();
    }
    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      const uri = this.config.connectionUri.trim();
      try {
        const parsed = new URL(uri);
        const dbFromPath = decodeURIComponent(
          parsed.pathname.replace(/^\//, "")
        );
        if (dbFromPath) return dbFromPath;
      } catch {
        const match = uri.match(
          /^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?[^/?]+\/([^?#]+)/i
        );
        if (match && match[1]) {
          try {
            return decodeURIComponent(match[1]);
          } catch {
            return match[1];
          }
        }
      }
    }
    return undefined;
  }

  private buildConnectionUri(): string {
    if (this.config.connectionUri && this.config.connectionUri.trim()) {
      return this.config.connectionUri.trim();
    }

    const host = this.config.host?.trim() || "localhost";
    const port = this.config.port ?? 27017;
    const username = this.config.username?.trim();
    const password = this.config.password ?? "";
    const dbName = this.config.databaseName?.trim();

    let auth = "";
    if (username) {
      auth =
        password !== ""
          ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
          : `${encodeURIComponent(username)}@`;
    }

    const path = dbName ? `/${encodeURIComponent(dbName)}` : "/";
    return `mongodb://${auth}${host}:${port}${path}`;
  }

  private resolveUriSchemeAndHostPort(): {
    scheme: "mongodb" | "mongodb+srv";
    hostPort: string;
  } {
    const rawUri = this.config.connectionUri?.trim() ?? "";
    const isSrv = /^mongodb\+srv:\/\//i.test(rawUri);
    const scheme = isSrv ? "mongodb+srv" : "mongodb";

    let host = this.config.host?.trim() || "";
    let port = this.config.port ?? 0;

    if (rawUri) {
      try {
        const parsed = new URL(rawUri);
        if (!host && parsed.hostname) {
          host = parsed.hostname;
        }
        if (!isSrv && !port && parsed.port) {
          const parsedPort = Number(parsed.port);
          if (Number.isFinite(parsedPort) && parsedPort > 0) {
            port = parsedPort;
          }
        }
      } catch {
        // Fallback for multi-host MongoDB seed lists like mongodb://user:pass@h1:27017,h2:27017/db
        const match = rawUri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?([^/?]+)/i);
        if (match && match[1]) {
          return { scheme, hostPort: match[1] };
        }
      }
    }

    const effectiveHost = host || "localhost";
    if (isSrv) {
      return { scheme, hostPort: effectiveHost };
    }
    const effectivePort = port > 0 ? port : 27017;
    return { scheme, hostPort: `${effectiveHost}:${effectivePort}` };
  }

  private async getClient(timeoutMs = DEFAULT_QUERY_TIMEOUT_MS): Promise<MongoClient> {
    if (this.client) {
      return this.client;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const uri = this.buildConnectionUri();
    const options: MongoClientOptions = {
      serverSelectionTimeoutMS: 10_000,
      socketTimeoutMS: clampTimeoutMs(timeoutMs),
      maxPoolSize: 5,
    };

    if (this.config.sslEnabled) {
      options.tls = true;
      options.tlsAllowInvalidCertificates = true;
    }

    const client = new MongoClient(uri, options);
    this.connectPromise = client
      .connect()
      .then((connected) => {
        this.client = connected;
        return connected;
      })
      .catch(async (err) => {
        this.connectPromise = null;
        await client.close().catch(() => {});
        throw err;
      });

    return this.connectPromise;
  }

  private requireDatabase(database?: string): string {
    const target =
      database && database.trim() ? database.trim() : this.defaultDatabase;
    if (!target) {
      throw new ValidationError("Database name is required");
    }
    return target;
  }

  async testConnection(): Promise<TestConnectionResult> {
    const start = performance.now();
    try {
      const client = await this.getClient(10_000);
      const targetDb = this.defaultDatabase || "admin";
      await client.db(targetDb).command({ ping: 1 });

      let version: string | undefined;
      try {
        const buildInfo = await client.db(targetDb).command({ buildInfo: 1 });
        if (typeof buildInfo?.version === "string") {
          version = buildInfo.version;
        }
      } catch {
        // buildInfo may require higher privileges; ping already succeeded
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
    try {
      const result = await client.db().admin().listDatabases();
      if (result.databases.length === 0 && this.defaultDatabase) {
        return [
          {
            name: this.defaultDatabase,
            isSystem: SYSTEM_DATABASES.has(this.defaultDatabase),
          },
        ];
      }
      return result.databases.map((db) => ({
        name: db.name,
        sizeBytes:
          typeof db.sizeOnDisk === "number" ? db.sizeOnDisk : undefined,
        isSystem: SYSTEM_DATABASES.has(db.name),
      }));
    } catch (error) {
      if (isMongoAuthError(error) && this.defaultDatabase) {
        return [
          {
            name: this.defaultDatabase,
            isSystem: SYSTEM_DATABASES.has(this.defaultDatabase),
          },
        ];
      }
      throw error;
    }
  }

  async provisionProjectDb(projectName: string): Promise<ProvisionResult> {
    const dbName = validateDdlIdentifier(projectName, "database");
    const username = validateDdlIdentifier(
      makeProvisionedUsername(projectName, 36),
      "user"
    );
    const password = crypto.randomBytes(18).toString("base64url");
    const client = await this.getClient();
    const db = client.db(dbName);

    let userCreated = false;
    try {
      await db.command({
        createUser: username,
        pwd: password,
        roles: [{ role: "readWrite", db: dbName }],
      });
      userCreated = true;

      const { scheme, hostPort } = this.resolveUriSchemeAndHostPort();
      const connectionUrl = `${scheme}://${username}:${encodeURIComponent(
        password
      )}@${hostPort}/${dbName}?authSource=${dbName}`;

      return {
        databaseName: dbName,
        username,
        password,
        connectionUrl,
        engine: this.engine,
      };
    } catch (error) {
      if (userCreated) {
        await db.command({ dropUser: username }).catch(() => {});
        await db.dropDatabase().catch(() => {});
      }
      throw error;
    }
  }

  async deleteDatabase(databaseName: string): Promise<void> {
    const dbName = validateDdlIdentifier(databaseName, "database");
    const client = await this.getClient();
    await client.db(dbName).dropDatabase();
  }

  async listObjects(
    database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]> {
    const dbName = this.requireDatabase(database);
    const client = await this.getClient();
    const db = client.db(dbName);

    const collections = await db.listCollections().toArray();
    const searchLower = opts?.search?.trim().toLowerCase() ?? "";

    let filtered = collections.filter((col) => {
      if (col.name.startsWith("system.")) return false;
      if (!searchLower) return true;
      return col.name.toLowerCase().includes(searchLower);
    });

    filtered.sort((a, b) => a.name.localeCompare(b.name));

    if (opts?.count !== undefined) {
      filtered = filtered.slice(0, clampRowLimit(opts.count));
    }

    const results = await Promise.all(
      filtered.map(async (col) => {
        let rowCountEstimate: number | undefined;
        if (col.type !== "view") {
          try {
            rowCountEstimate = await db
              .collection(col.name)
              .estimatedDocumentCount({ maxTimeMS: 5_000 });
          } catch {
            rowCountEstimate = undefined;
          }
        }
        return {
          name: col.name,
          type: col.type === "view" ? ("view" as const) : ("collection" as const),
          rowCountEstimate,
        };
      })
    );

    return results;
  }

  async getObjectSchema(): Promise<ObjectSchema> {
    throw new ValidationError(
      "Structure inspection is not supported for MongoDB"
    );
  }

  async browseData(options: BrowseDataOptions): Promise<BrowseDataResult> {
    if (!options.objectName || !options.objectName.trim()) {
      throw new ValidationError("Collection name is required");
    }

    const start = performance.now();
    const dbName = this.requireDatabase(options.database);
    const limit = clampRowLimit(options.limit);
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const skip = (page - 1) * limit;

    let parsedFilter: Record<string, unknown> = {};
    if (options.filter && options.filter.trim()) {
      let raw: unknown;
      try {
        raw = JSON.parse(options.filter);
      } catch {
        throw new ValidationError("MongoDB filter must be valid JSON");
      }
      if (!isPlainObject(raw)) {
        throw new ValidationError("MongoDB filter must be a JSON object");
      }
      parsedFilter = convertFilterIds(raw);
    }

    const sortSpec: Record<string, 1 | -1> = {};
    if (options.sortBy && options.sortBy.trim()) {
      sortSpec[options.sortBy.trim()] = options.sortDir === "desc" ? -1 : 1;
    }

    const client = await this.getClient();
    const collection = client.db(dbName).collection(options.objectName.trim());

    const findCursor = collection
      .find(parsedFilter as Filter<Document>)
      .skip(skip)
      .limit(limit)
      .maxTimeMS(DEFAULT_QUERY_TIMEOUT_MS);

    if (Object.keys(sortSpec).length > 0) {
      findCursor.sort(sortSpec as Sort);
    }

    const [totalCount, docs] = await Promise.all([
      collection.countDocuments(parsedFilter as Filter<Document>, {
        maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS,
      }),
      findCursor.toArray(),
    ]);

    const rows = docs.map((doc) => serializeDocument(doc));
    const columns = extractColumns(rows);

    return {
      columns,
      rows,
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

    let rawCommand: unknown;
    try {
      rawCommand = JSON.parse(query);
    } catch {
      throw new ValidationError("MongoDB query must be valid JSON");
    }

    if (!isPlainObject(rawCommand)) {
      throw new ValidationError("MongoDB query must be a JSON object");
    }

    if (
      typeof rawCommand.collection !== "string" ||
      !rawCommand.collection.trim()
    ) {
      throw new ValidationError("MongoDB query requires a 'collection' string");
    }

    if (
      typeof rawCommand.operation !== "string" ||
      !SUPPORTED_OPERATIONS.has(rawCommand.operation)
    ) {
      throw new ValidationError(
        "Unsupported MongoDB operation. Allowed: find, aggregate, countDocuments, insertOne, updateOne, deleteOne"
      );
    }

    const cmd = rawCommand as unknown as MongoCommandPayload;
    const limit = clampRowLimit(
      typeof cmd.limit === "number" ? cmd.limit : opts?.limit
    );
    const dbName = this.requireDatabase(opts?.database);
    const client = await this.getClient(timeoutMs);
    const collection = client.db(dbName).collection(cmd.collection.trim());

    switch (cmd.operation) {
      case "find": {
        if (cmd.filter !== undefined && !isPlainObject(cmd.filter)) {
          throw new ValidationError("'filter' must be a JSON object");
        }
        if (cmd.projection !== undefined && !isPlainObject(cmd.projection)) {
          throw new ValidationError("'projection' must be a JSON object");
        }
        if (cmd.sort !== undefined && !isPlainObject(cmd.sort)) {
          throw new ValidationError("'sort' must be a JSON object");
        }

        const filter = cmd.filter ? convertFilterIds(cmd.filter) : {};
        const cursor = collection
          .find(filter as Filter<Document>, {
            projection: cmd.projection as Document | undefined,
          })
          .maxTimeMS(timeoutMs)
          .limit(limit + 1);

        if (cmd.sort) {
          cursor.sort(cmd.sort as Sort);
        }

        const docs = await cursor.toArray();
        const truncated = docs.length > limit;
        const rows = (truncated ? docs.slice(0, limit) : docs).map((doc) =>
          serializeDocument(doc)
        );
        const columns = extractColumns(rows);

        return {
          columns,
          rows,
          rowCount: rows.length,
          executionTimeMs: Math.round(performance.now() - start),
          truncated,
          commandType: "find",
        };
      }

      case "aggregate": {
        if (!Array.isArray(cmd.pipeline)) {
          throw new ValidationError("'pipeline' must be a JSON array");
        }
        for (const stage of cmd.pipeline) {
          if (!isPlainObject(stage)) {
            throw new ValidationError("Each pipeline stage must be an object");
          }
        }

        const cursor = collection.aggregate(cmd.pipeline as Document[], {
          maxTimeMS: timeoutMs,
        });
        const docs: Document[] = [];
        try {
          while (docs.length <= limit && (await cursor.hasNext())) {
            const doc = await cursor.next();
            if (doc !== null) {
              docs.push(doc);
            }
          }
        } finally {
          await cursor.close().catch(() => {});
        }

        const truncated = docs.length > limit;
        const rows = (truncated ? docs.slice(0, limit) : docs).map((doc) =>
          serializeDocument(doc)
        );
        const columns = extractColumns(rows);

        return {
          columns,
          rows,
          rowCount: rows.length,
          executionTimeMs: Math.round(performance.now() - start),
          truncated,
          commandType: "aggregate",
        };
      }

      case "countDocuments": {
        if (cmd.filter !== undefined && !isPlainObject(cmd.filter)) {
          throw new ValidationError("'filter' must be a JSON object");
        }
        const filter = cmd.filter ? convertFilterIds(cmd.filter) : {};
        const count = await collection.countDocuments(
          filter as Filter<Document>,
          { maxTimeMS: timeoutMs }
        );
        return {
          columns: ["count"],
          rows: [{ count }],
          rowCount: 1,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "countDocuments",
        };
      }

      case "insertOne": {
        if (!isPlainObject(cmd.document)) {
          throw new ValidationError("'document' must be a JSON object");
        }
        const docToInsert =
          "_id" in cmd.document
            ? { ...cmd.document, _id: toMongoIdIfValid(cmd.document._id) }
            : { ...cmd.document };
        const res = await collection.insertOne(docToInsert as Document, {
          maxTimeMS: timeoutMs,
        });
        return {
          columns: ["acknowledged", "insertedId"],
          rows: [
            {
              acknowledged: res.acknowledged,
              insertedId: serializeMongoValue(res.insertedId),
            },
          ],
          rowCount: 1,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "insertOne",
          message: `Inserted document ${String(
            serializeMongoValue(res.insertedId)
          )}`,
        };
      }

      case "updateOne": {
        if (!isPlainObject(cmd.filter)) {
          throw new ValidationError("'filter' must be a JSON object");
        }
        if (!isPlainObject(cmd.update)) {
          throw new ValidationError("'update' must be a JSON object");
        }
        const filter = convertFilterIds(cmd.filter);
        const res = await collection.updateOne(
          filter as Filter<Document>,
          cmd.update as Document,
          { maxTimeMS: timeoutMs }
        );
        const row = {
          matchedCount: res.matchedCount,
          modifiedCount: res.modifiedCount,
          upsertedId: res.upsertedId
            ? serializeMongoValue(res.upsertedId)
            : null,
        };
        return {
          columns: ["matchedCount", "modifiedCount", "upsertedId"],
          rows: [row],
          rowCount: res.modifiedCount,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "updateOne",
          message: `Matched ${res.matchedCount}, modified ${res.modifiedCount}`,
        };
      }

      case "deleteOne": {
        if (!isPlainObject(cmd.filter)) {
          throw new ValidationError("'filter' must be a JSON object");
        }
        const filter = convertFilterIds(cmd.filter);
        const res = await collection.deleteOne(filter as Filter<Document>, {
          maxTimeMS: timeoutMs,
        });
        return {
          columns: ["deletedCount"],
          rows: [{ deletedCount: res.deletedCount }],
          rowCount: res.deletedCount,
          executionTimeMs: Math.round(performance.now() - start),
          truncated: false,
          commandType: "deleteOne",
          message: `Deleted ${res.deletedCount} document(s)`,
        };
      }
    }
  }

  async insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Collection name is required");
    }
    const dbName = this.requireDatabase(target.database);
    const client = await this.getClient();
    const collection = client.db(dbName).collection(target.objectName.trim());

    const doc: Document = { ...data };
    if ("_id" in doc) {
      doc._id = toMongoIdIfValid(doc._id);
    }

    const res = await collection.insertOne(doc, {
      maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS,
    });

    return serializeDocument({ ...doc, _id: res.insertedId });
  }

  async updateRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Collection name is required");
    }
    if (Object.keys(primaryKey).length === 0) {
      throw new ValidationError("Primary key is required for update");
    }

    const updateFields = { ...data };
    delete updateFields._id;
    if (Object.keys(updateFields).length === 0) {
      throw new ValidationError("Update data cannot be empty");
    }

    const dbName = this.requireDatabase(target.database);
    const client = await this.getClient();
    const collection = client.db(dbName).collection(target.objectName.trim());

    const objectIdFilter = convertFilterIds(primaryKey);
    let updated = await collection.findOneAndUpdate(
      objectIdFilter as Filter<Document>,
      { $set: updateFields },
      { returnDocument: "after", maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS }
    );

    if (
      !updated &&
      typeof primaryKey._id === "string" &&
      HEX_24_REGEX.test(primaryKey._id)
    ) {
      updated = await collection.findOneAndUpdate(
        primaryKey as Filter<Document>,
        { $set: updateFields },
        { returnDocument: "after", maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS }
      );
    }

    return updated ? serializeDocument(updated) : {};
  }

  async deleteRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>
  ): Promise<{ deletedCount: number }> {
    if (!target.objectName || !target.objectName.trim()) {
      throw new ValidationError("Collection name is required");
    }
    if (Object.keys(primaryKey).length === 0) {
      throw new ValidationError("Primary key is required for deletion");
    }

    const dbName = this.requireDatabase(target.database);
    const client = await this.getClient();
    const collection = client.db(dbName).collection(target.objectName.trim());

    const objectIdFilter = convertFilterIds(primaryKey);
    let res = await collection.deleteOne(objectIdFilter as Filter<Document>, {
      maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS,
    });

    if (
      res.deletedCount === 0 &&
      typeof primaryKey._id === "string" &&
      HEX_24_REGEX.test(primaryKey._id)
    ) {
      res = await collection.deleteOne(primaryKey as Filter<Document>, {
        maxTimeMS: DEFAULT_QUERY_TIMEOUT_MS,
      });
    }

    return { deletedCount: res.deletedCount ?? 0 };
  }

  async listUsers(database?: string): Promise<DbUserInfo[]> {
    const client = await this.getClient();
    const targetDb = database?.trim() || this.defaultDatabase || "admin";
    const res = (await client
      .db(targetDb)
      .command({ usersInfo: 1 })) as {
      users?: Array<{
        user?: string;
        roles?: Array<{ role?: string; db?: string }>;
      }>;
    };
    return (res.users ?? []).map((u) => ({
      username: String(u.user ?? ""),
      roles: (u.roles ?? []).map((r) => `${r.role ?? ""}@${r.db ?? ""}`),
    }));
  }

  async rotateUserPassword(
    username: string,
    newPassword: string,
    databaseName: string
  ): Promise<{ connectionUrl: string }> {
    const cleanUser = validateExistingMongoUsername(username);
    const cleanDb = validateDdlIdentifier(databaseName, "database");
    const client = await this.getClient();
    await client.db(cleanDb).command({
      updateUser: cleanUser,
      pwd: newPassword,
    });
    const { scheme, hostPort } = this.resolveUriSchemeAndHostPort();
    return {
      connectionUrl: `${scheme}://${encodeURIComponent(
        cleanUser
      )}:${encodeURIComponent(newPassword)}@${hostPort}/${cleanDb}?authSource=${cleanDb}`,
    };
  }

  async dropUser(username: string, databaseName?: string): Promise<void> {
    const cleanUser = validateExistingMongoUsername(username);
    const cleanDb = validateDdlIdentifier(
      databaseName || this.defaultDatabase || "admin",
      "database"
    );
    const client = await this.getClient();
    try {
      await client.db(cleanDb).command({ dropUser: cleanUser });
    } catch (err) {
      const code = (err as { code?: number; codeName?: string })?.code;
      const codeName = (err as { codeName?: string })?.codeName;
      if (code === 11 || codeName === "UserNotFound") {
        return;
      }
      throw err;
    }
  }

  async close(): Promise<void> {
    const pending = this.connectPromise;
    const active = this.client;
    this.connectPromise = null;
    this.client = null;

    if (active) {
      await active.close().catch(() => {});
      return;
    }
    if (pending) {
      const client = await pending.catch(() => null);
      if (client) {
        await client.close().catch(() => {});
      }
    }
  }
}
