import { eq } from "drizzle-orm";
import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { servers } from "@/lib/db/schema";
import { MariaDbAdapter } from "./mariadb";
import { MongoAdapter } from "./mongodb";
import { PostgresAdapter } from "./postgres";
import { RedisAdapter } from "./redis";
import { SqliteAdapter } from "./sqlite";
import type {
  AdapterCapabilities,
  DatabaseAdapter,
  DbEngine,
  ServerConfig,
} from "./types";

export * from "./types";
export {
  PostgresAdapter,
  MariaDbAdapter,
  MongoAdapter,
  RedisAdapter,
  SqliteAdapter,
};

export class ServerNotFoundError extends Error {
  readonly status = 404;
  constructor(serverId: string) {
    super(`Server "${serverId}" not found`);
    this.name = "ServerNotFoundError";
  }
}

const CAPABILITIES_BY_ENGINE: Record<DbEngine, AdapterCapabilities> = {
  postgres: {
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
  },
  mariadb: {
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
  },
  mysql: {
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
  },
  mongodb: {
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
  },
  redis: {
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
  },
  sqlite: {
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
  },
};

export function getAdapterCapabilities(engine: DbEngine): AdapterCapabilities {
  const caps = CAPABILITIES_BY_ENGINE[engine];
  if (!caps) {
    throw new Error(`Unsupported database engine: ${String(engine)}`);
  }
  return { ...caps };
}

export function getAdapter(serverConfig: ServerConfig): DatabaseAdapter {
  switch (serverConfig.engine) {
    case "postgres":
      return new PostgresAdapter(serverConfig);
    case "mariadb":
    case "mysql":
      return new MariaDbAdapter(serverConfig);
    case "mongodb":
      return new MongoAdapter(serverConfig);
    case "redis":
      return new RedisAdapter(serverConfig);
    case "sqlite":
      return new SqliteAdapter(serverConfig);
    default: {
      const exhaustive: never = serverConfig.engine;
      throw new Error(`Unsupported database engine: ${String(exhaustive)}`);
    }
  }
}

export async function getServerConfigForAdapter(
  serverId: string
): Promise<ServerConfig> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1);

  if (!row) {
    throw new ServerNotFoundError(serverId);
  }

  return {
    id: row.id,
    name: row.name,
    engine: row.engine,
    host: row.host ?? null,
    port: row.port ?? null,
    username: row.username ?? null,
    password: row.passwordEncrypted
      ? decryptSecret(row.passwordEncrypted)
      : null,
    connectionUri: row.connectionUriEncrypted
      ? decryptSecret(row.connectionUriEncrypted)
      : null,
    databaseName: row.databaseName ?? null,
    sslEnabled: Boolean(row.sslEnabled),
    readOnly: Boolean(row.readOnly),
  };
}
