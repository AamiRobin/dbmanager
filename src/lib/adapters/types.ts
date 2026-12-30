import type { DbEngine } from "@/lib/db/schema";

export type { DbEngine };

export interface AdapterCapabilities {
  supportsDatabases: boolean;
  supportsSchemas: boolean;
  supportsProvisioning: boolean;
  supportsStructure: boolean;
  supportsSqlQuery: boolean;
  supportsJsonQuery: boolean;
  supportsCommandQuery: boolean;
  supportsRowCrud: boolean;
  supportsKeyValue: boolean;
  queryLanguage: "sql" | "json" | "redis";
  objectLabel: "Table" | "Collection" | "Key";
}

export interface ServerConfig {
  id: string;
  name: string;
  engine: DbEngine;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  password?: string | null;
  connectionUri?: string | null;
  databaseName?: string | null;
  sslEnabled: boolean;
  readOnly?: boolean;
}

export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  version?: string;
  error?: string;
}

export interface DatabaseInfo {
  name: string;
  sizeBytes?: number;
  owner?: string;
  isSystem?: boolean;
}

export interface ProvisionResult {
  databaseName: string;
  username: string;
  password: string;
  connectionUrl: string;
  engine: DbEngine;
}

export interface ObjectInfo {
  schema?: string;
  name: string;
  type: "table" | "view" | "collection" | "key" | "key_prefix";
  rowCountEstimate?: number;
  ttlSeconds?: number;
  keyType?: string;
}

export interface ColumnSchema {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue?: string | null;
}

export interface IndexSchema {
  name: string;
  columns: string[];
  unique: boolean;
  definition?: string;
}

export interface ForeignKeySchema {
  fromSchema?: string;
  fromTable: string;
  fromColumn: string;
  toSchema?: string;
  toTable: string;
  toColumn: string;
  constraintName?: string;
}

export interface DbUserInfo {
  username: string;
  host?: string;
  superuser?: boolean;
  roles?: string[];
}

export interface ObjectSchema {
  objectName: string;
  schema?: string;
  columns: ColumnSchema[];
  indexes: IndexSchema[];
  primaryKeyColumns: string[];
}

export interface BrowseDataOptions {
  database?: string;
  schema?: string;
  objectName: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  filter?: string;
  prefix?: string;
  cursor?: string;
}

export interface BrowseDataResult {
  columns: string[];
  rows: Record<string, unknown>[];
  totalCount?: number;
  nextCursor?: string;
  page: number;
  limit: number;
  executionTimeMs: number;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  executionTimeMs: number;
  truncated: boolean;
  commandType?: string;
  message?: string;
}

export interface RecordTarget {
  database?: string;
  schema?: string;
  objectName: string;
}

export interface DatabaseAdapter {
  readonly engine: DbEngine;
  readonly capabilities: AdapterCapabilities;
  testConnection(): Promise<TestConnectionResult>;
  listDatabases(): Promise<DatabaseInfo[]>;
  provisionProjectDb(projectName: string): Promise<ProvisionResult>;
  deleteDatabase(databaseName: string): Promise<void>;
  listObjects(
    database?: string,
    opts?: { search?: string; cursor?: string; count?: number }
  ): Promise<ObjectInfo[]>;
  getObjectSchema(
    objectName: string,
    database?: string,
    schema?: string
  ): Promise<ObjectSchema>;
  listForeignKeys?(database?: string): Promise<ForeignKeySchema[]>;
  listUsers?(database?: string): Promise<DbUserInfo[]>;
  rotateUserPassword?(
    username: string,
    newPassword: string,
    databaseName: string
  ): Promise<{ connectionUrl: string }>;
  dropUser?(username: string, databaseName?: string): Promise<void>;
  browseData(options: BrowseDataOptions): Promise<BrowseDataResult>;
  executeQuery(
    query: string,
    opts?: { database?: string; timeoutMs?: number; limit?: number }
  ): Promise<QueryResult>;
  insertRecord(
    target: RecordTarget,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>>;
  updateRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>>;
  deleteRecord(
    target: RecordTarget,
    primaryKey: Record<string, unknown>
  ): Promise<{ deletedCount: number }>;
  close(): Promise<void>;
}
