import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbEngine, ServerConfig } from "@/lib/adapters/types";
import { ValidationError } from "@/lib/validators";

// --- Hoisted Driver Mocks ---

const pgMocks = vi.hoisted(() => {
  const poolQueriesByDb = new Map<string, ReturnType<typeof vi.fn>>();
  const createdConfigs: Array<Record<string, unknown>> = [];
  const endMock = vi.fn(async () => {});

  const makePool = (cfg: Record<string, unknown>) => {
    createdConfigs.push(cfg);
    let dbKey = typeof cfg.database === "string" ? cfg.database : "";
    if (!dbKey && typeof cfg.connectionString === "string") {
      try {
        dbKey = new URL(cfg.connectionString).pathname.replace(/^\//, "");
      } catch {
        dbKey = "default";
      }
    }
    if (!dbKey) dbKey = "postgres";

    const queryFn = vi.fn(async () => ({ rows: [], fields: [], rowCount: 0 }));
    poolQueriesByDb.set(dbKey, queryFn);

    return {
      query: queryFn,
      connect: vi.fn(async () => ({
        query: queryFn,
        release: vi.fn(),
      })),
      end: endMock,
      on: vi.fn(),
    };
  };

  return {
    poolQueriesByDb,
    createdConfigs,
    endMock,
    Pool: vi.fn(function (this: unknown, cfg: Record<string, unknown>) {
      return makePool(cfg);
    }),
    reset() {
      poolQueriesByDb.clear();
      createdConfigs.length = 0;
      endMock.mockClear();
      this.Pool.mockClear();
    },
  };
});

vi.mock("pg", async () => {
  const actual = await vi.importActual<typeof import("pg")>("pg");
  return {
    ...actual,
    Pool: pgMocks.Pool,
  };
});

const mysqlMocks = vi.hoisted(() => {
  const poolQuery = vi.fn<(...args: unknown[]) => Promise<unknown[]>>(
    async () => [[], []]
  );
  const poolEnd = vi.fn(async () => {});
  const connQuery = vi.fn<(...args: unknown[]) => Promise<unknown[]>>(
    async () => [[], []]
  );
  const connEnd = vi.fn(async () => {});

  const createPool = vi.fn(() => ({
    query: poolQuery,
    end: poolEnd,
  }));
  const createConnection = vi.fn(async () => ({
    query: connQuery,
    end: connEnd,
  }));

  return {
    poolQuery,
    poolEnd,
    connQuery,
    connEnd,
    createPool,
    createConnection,
    reset() {
      poolQuery.mockReset().mockResolvedValue([[], []]);
      poolEnd.mockClear();
      connQuery.mockReset().mockResolvedValue([[], []]);
      connEnd.mockClear();
      createPool.mockClear();
      createConnection.mockClear();
    },
  };
});

vi.mock("mysql2/promise", () => ({
  default: {
    createPool: mysqlMocks.createPool,
    createConnection: mysqlMocks.createConnection,
  },
  createPool: mysqlMocks.createPool,
  createConnection: mysqlMocks.createConnection,
}));

const mongoMocks = vi.hoisted(() => {
  const commandsByDb = new Map<string, ReturnType<typeof vi.fn>>();
  const dropDatabaseByDb = new Map<string, ReturnType<typeof vi.fn>>();
  const collectionFind = vi.fn();
  const collectionCountDocuments = vi.fn(async () => 0);
  const closeMock = vi.fn(async () => {});
  const connectUris: string[] = [];

  const getDbCommands = (dbName: string) => {
    let fn = commandsByDb.get(dbName);
    if (!fn) {
      fn = vi.fn(async () => ({ ok: 1 }));
      commandsByDb.set(dbName, fn);
    }
    return fn;
  };

  const getDropDb = (dbName: string) => {
    let fn = dropDatabaseByDb.get(dbName);
    if (!fn) {
      fn = vi.fn(async () => true);
      dropDatabaseByDb.set(dbName, fn);
    }
    return fn;
  };

  const MongoClient = vi.fn(function (this: unknown, uri: string) {
    connectUris.push(uri);
    const clientObj = {
      connect: vi.fn(async () => clientObj),
      close: closeMock,
      db: vi.fn((name = "test") => ({
        command: getDbCommands(name),
        dropDatabase: getDropDb(name),
        admin: () => ({
          listDatabases: vi.fn(async () => ({ databases: [] })),
        }),
        listCollections: () => ({ toArray: vi.fn(async () => []) }),
        collection: vi.fn(() => ({
          find: collectionFind,
          countDocuments: collectionCountDocuments,
        })),
      })),
    };
    return clientObj;
  });

  return {
    MongoClient,
    commandsByDb,
    dropDatabaseByDb,
    collectionFind,
    collectionCountDocuments,
    closeMock,
    connectUris,
    reset() {
      commandsByDb.clear();
      dropDatabaseByDb.clear();
      collectionFind.mockReset();
      collectionCountDocuments.mockReset().mockResolvedValue(0);
      closeMock.mockClear();
      connectUris.length = 0;
      MongoClient.mockClear();
    },
  };
});

vi.mock("mongodb", async () => {
  const actual = await vi.importActual<typeof import("mongodb")>("mongodb");
  return {
    ...actual,
    MongoClient: mongoMocks.MongoClient,
  };
});

const redisMocks = vi.hoisted(() => {
  const instance = {
    status: "ready",
    on: vi.fn(),
    connect: vi.fn(async () => {}),
    select: vi.fn(async () => "OK"),
    scan: vi.fn(async () => ["0", []] as [string, string[]]),
    keys: vi.fn(async () => []),
    pipeline: vi.fn(() => ({
      type: vi.fn(),
      ttl: vi.fn(),
      exec: vi.fn(async () => []),
    })),
    type: vi.fn(async () => "string"),
    ttl: vi.fn(async () => -1),
    get: vi.fn(async () => "val"),
    hgetall: vi.fn(async () => ({})),
    lrange: vi.fn(async () => []),
    smembers: vi.fn(async () => []),
    zrange: vi.fn(async () => []),
    info: vi.fn(async () => ""),
    ping: vi.fn(async () => "PONG"),
    call: vi.fn(async () => "OK"),
    del: vi.fn(async () => 1),
    quit: vi.fn(async () => "OK"),
    disconnect: vi.fn(),
  };

  const Redis = vi.fn(function (this: unknown) {
    return instance;
  });

  return {
    Redis,
    instance,
    reset() {
      Redis.mockClear();
      instance.on.mockClear();
      instance.connect.mockReset().mockResolvedValue(undefined);
      instance.select.mockReset().mockResolvedValue("OK");
      instance.scan.mockReset().mockResolvedValue(["0", []]);
      instance.keys.mockReset().mockResolvedValue([]);
      instance.pipeline.mockReset().mockImplementation(() => ({
        type: vi.fn(),
        ttl: vi.fn(),
        exec: vi.fn(async () => []),
      }));
      instance.type.mockReset().mockResolvedValue("string");
      instance.ttl.mockReset().mockResolvedValue(-1);
      instance.get.mockReset().mockResolvedValue("val");
      instance.info.mockReset().mockResolvedValue("");
      instance.ping.mockReset().mockResolvedValue("PONG");
      instance.call.mockReset().mockResolvedValue("OK");
      instance.del.mockReset().mockResolvedValue(1);
      instance.quit.mockReset().mockResolvedValue("OK");
      instance.disconnect.mockClear();
    },
  };
});

vi.mock("ioredis", () => ({
  default: redisMocks.Redis,
}));

// Import adapters after mocks are registered
import {
  MariaDbAdapter,
  MongoAdapter,
  PostgresAdapter,
  RedisAdapter,
  SqliteAdapter,
  getAdapter,
  getAdapterCapabilities,
} from "@/lib/adapters";

function makeServerConfig(
  engine: DbEngine,
  overrides: Partial<ServerConfig> = {}
): ServerConfig {
  return {
    id: `srv-${engine}`,
    name: `Test ${engine}`,
    engine,
    host: "db-host",
    port: null,
    username: "root",
    password: "pw",
    connectionUri: null,
    databaseName: null,
    sslEnabled: false,
    ...overrides,
  };
}

describe("Adapter Factory & Capabilities + Mocked Driver Unit Tests", () => {
  beforeEach(() => {
    pgMocks.reset();
    mysqlMocks.reset();
    mongoMocks.reset();
    redisMocks.reset();
  });

  describe("getAdapter & getAdapterCapabilities", () => {
    it("instantiates the right adapter class for all 6 engines", () => {
      expect(getAdapter(makeServerConfig("postgres"))).toBeInstanceOf(
        PostgresAdapter
      );
      expect(getAdapter(makeServerConfig("mariadb"))).toBeInstanceOf(
        MariaDbAdapter
      );
      const mysqlAdapter = getAdapter(makeServerConfig("mysql"));
      expect(mysqlAdapter).toBeInstanceOf(MariaDbAdapter);
      expect(mysqlAdapter.engine).toBe("mysql");

      expect(getAdapter(makeServerConfig("mongodb"))).toBeInstanceOf(
        MongoAdapter
      );
      expect(getAdapter(makeServerConfig("redis"))).toBeInstanceOf(
        RedisAdapter
      );
      expect(
        getAdapter(makeServerConfig("sqlite", { databaseName: ":memory:" }))
      ).toBeInstanceOf(SqliteAdapter);
    });

    it.each<[DbEngine, Record<string, unknown>]>([
      [
        "postgres",
        {
          supportsDatabases: true,
          supportsSchemas: true,
          supportsProvisioning: true,
          supportsStructure: true,
          supportsSqlQuery: true,
          queryLanguage: "sql",
          objectLabel: "Table",
        },
      ],
      [
        "mariadb",
        {
          supportsDatabases: true,
          supportsSchemas: false,
          supportsProvisioning: true,
          supportsStructure: true,
          supportsSqlQuery: true,
          queryLanguage: "sql",
          objectLabel: "Table",
        },
      ],
      [
        "mysql",
        {
          supportsDatabases: true,
          supportsSchemas: false,
          supportsProvisioning: true,
          supportsStructure: true,
          supportsSqlQuery: true,
          queryLanguage: "sql",
          objectLabel: "Table",
        },
      ],
      [
        "mongodb",
        {
          supportsDatabases: true,
          supportsSchemas: false,
          supportsProvisioning: true,
          supportsStructure: false,
          supportsJsonQuery: true,
          queryLanguage: "json",
          objectLabel: "Collection",
        },
      ],
      [
        "redis",
        {
          supportsDatabases: true,
          supportsSchemas: false,
          supportsProvisioning: false,
          supportsStructure: false,
          supportsCommandQuery: true,
          supportsKeyValue: true,
          queryLanguage: "redis",
          objectLabel: "Key",
        },
      ],
      [
        "sqlite",
        {
          supportsDatabases: false,
          supportsSchemas: false,
          supportsProvisioning: false,
          supportsStructure: true,
          supportsSqlQuery: true,
          queryLanguage: "sql",
          objectLabel: "Table",
        },
      ],
    ])("returns expected capabilities for %s", (engine, expectedSubset) => {
      const caps = getAdapterCapabilities(engine);
      expect(caps).toMatchObject(expectedSubset);
      expect(getAdapter(makeServerConfig(engine)).capabilities).toEqual(caps);
    });
  });

  describe("PostgresAdapter.provisionProjectDb", () => {
    it("creates least-privilege user/DB, revokes PUBLIC, resolves host/port from connectionUri", async () => {
      const adapter = new PostgresAdapter(
        makeServerConfig("postgres", {
          host: null,
          port: null,
          connectionUri: "postgresql://postgres:admin@shared-pg-dokploy:5439/postgres",
        })
      );

      const res = await adapter.provisionProjectDb("billing_app");

      expect(res.databaseName).toBe("billing_app");
      expect(res.username).toBe("billing_app_usr");
      expect(res.password.length).toBeGreaterThanOrEqual(20);
      expect(res.engine).toBe("postgres");
      expect(res.connectionUrl).toBe(
        `postgresql://billing_app_usr:${encodeURIComponent(
          res.password
        )}@shared-pg-dokploy:5439/billing_app`
      );

      const adminQuery = pgMocks.poolQueriesByDb.get("postgres");
      const dbQuery = pgMocks.poolQueriesByDb.get("billing_app");
      expect(adminQuery).toBeDefined();
      expect(dbQuery).toBeDefined();

      const adminSqls = adminQuery!.mock.calls.map((c) => String(c[0]));
      expect(adminSqls[0]).toMatch(
        /^CREATE USER "billing_app_usr" WITH PASSWORD /
      );
      expect(adminSqls[1]).toBe(
        'CREATE DATABASE "billing_app" OWNER "billing_app_usr"'
      );
      expect(adminSqls[2]).toBe(
        'REVOKE ALL ON DATABASE "billing_app" FROM PUBLIC'
      );

      const dbSqls = dbQuery!.mock.calls.map((c) => String(c[0]));
      expect(dbSqls).toEqual([
        "REVOKE ALL ON SCHEMA public FROM PUBLIC",
        'GRANT ALL ON SCHEMA public TO "billing_app_usr"',
      ]);

      await adapter.close();
      expect(pgMocks.endMock).toHaveBeenCalledTimes(2);
    });

    it("rejects invalid or reserved DDL project names", async () => {
      const adapter = new PostgresAdapter(makeServerConfig("postgres"));
      await expect(adapter.provisionProjectDb("BadName")).rejects.toThrow(
        ValidationError
      );
      await expect(adapter.provisionProjectDb("postgres")).rejects.toThrow(
        ValidationError
      );
    });

    it("runs compensating DROP DATABASE and DROP USER on mid-provision failure", async () => {
      const adapter = new PostgresAdapter(makeServerConfig("postgres"));

      // Intercept Pool creation: fail on schema grant inside target DB
      pgMocks.Pool.mockImplementationOnce(function () {
        const queryFn = vi.fn(async () => ({ rows: [], fields: [], rowCount: 0 }));
        pgMocks.poolQueriesByDb.set("postgres", queryFn);
        return {
          query: queryFn,
          connect: vi.fn(),
          end: pgMocks.endMock,
          on: vi.fn(),
        };
      }).mockImplementationOnce(function () {
        const dbQueryFn = vi
          .fn()
          .mockResolvedValueOnce({ rows: [] })
          .mockRejectedValueOnce(new Error("permission denied for schema public"));
        pgMocks.poolQueriesByDb.set("orders_app", dbQueryFn);
        return {
          query: dbQueryFn,
          connect: vi.fn(),
          end: pgMocks.endMock,
          on: vi.fn(),
        };
      });

      await expect(adapter.provisionProjectDb("orders_app")).rejects.toThrow(
        /permission denied/
      );

      const adminSqls = pgMocks.poolQueriesByDb
        .get("postgres")!
        .mock.calls.map((c) => String(c[0]));
      expect(adminSqls).toContain('DROP DATABASE IF EXISTS "orders_app"');
      expect(adminSqls).toContain('DROP USER IF EXISTS "orders_app_usr"');
    });
  });

  describe("MariaDbAdapter.provisionProjectDb", () => {
    it("creates database, user@'%', grants privileges, and flushes privileges with mysql2.escape", async () => {
      const adapter = new MariaDbAdapter(
        makeServerConfig("mariadb", {
          host: null,
          port: null,
          connectionUri: "mysql://root:pass@mariadb-dokploy:3307/mysql",
        })
      );

      const res = await adapter.provisionProjectDb("analytics_v2");
      expect(res.databaseName).toBe("analytics_v2");
      expect(res.username).toBe("analytics_v2_usr");
      expect(res.connectionUrl).toBe(
        `mysql://analytics_v2_usr:${encodeURIComponent(
          res.password
        )}@mariadb-dokploy:3307/analytics_v2`
      );

      const sqlCalls = mysqlMocks.poolQuery.mock.calls.map((c) => String(c[0]));
      expect(sqlCalls[0]).toBe(
        "CREATE DATABASE `analytics_v2` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
      );
      expect(sqlCalls[1]).toMatch(
        /^CREATE USER 'analytics_v2_usr'@'%' IDENTIFIED BY '/
      );
      expect(sqlCalls[2]).toBe(
        "GRANT ALL PRIVILEGES ON `analytics\\_v2`.* TO 'analytics_v2_usr'@'%'"
      );
      expect(sqlCalls[3]).toBe("FLUSH PRIVILEGES");
    });

    it("runs compensating DROP USER and DROP DATABASE on failure", async () => {
      const adapter = new MariaDbAdapter(makeServerConfig("mysql"));

      mysqlMocks.poolQuery
        .mockResolvedValueOnce([{}, []] as never) // CREATE DATABASE
        .mockResolvedValueOnce([{}, []] as never) // CREATE USER
        .mockRejectedValueOnce(new Error("GRANT failed")) // GRANT
        .mockResolvedValue([{}, []] as never);

      await expect(adapter.provisionProjectDb("shop_db")).rejects.toThrow(
        /GRANT failed/
      );

      const sqlCalls = mysqlMocks.poolQuery.mock.calls.map((c) => String(c[0]));
      expect(sqlCalls).toContain("DROP USER IF EXISTS 'shop_db_usr'@'%'");
      expect(sqlCalls).toContain("DROP DATABASE IF EXISTS `shop_db`");
    });
  });

  describe("MongoAdapter", () => {
    it("provisions scoped readWrite user for mongodb:// and mongodb+srv://", async () => {
      const standardAdapter = new MongoAdapter(
        makeServerConfig("mongodb", {
          host: null,
          port: null,
          connectionUri: "mongodb://root:pass@mongo-internal:27018/admin",
        })
      );
      const stdRes = await standardAdapter.provisionProjectDb("crm_store");
      expect(stdRes.databaseName).toBe("crm_store");
      expect(stdRes.username).toBe("crm_store_usr");
      expect(stdRes.connectionUrl).toBe(
        `mongodb://crm_store_usr:${encodeURIComponent(
          stdRes.password
        )}@mongo-internal:27018/crm_store?authSource=crm_store`
      );

      const cmdFn = mongoMocks.commandsByDb.get("crm_store");
      expect(cmdFn).toHaveBeenCalledWith({
        createUser: "crm_store_usr",
        pwd: stdRes.password,
        roles: [{ role: "readWrite", db: "crm_store" }],
      });

      const srvAdapter = new MongoAdapter(
        makeServerConfig("mongodb", {
          host: null,
          port: null,
          connectionUri: "mongodb+srv://root:pass@cluster0.example.net/admin",
        })
      );
      const srvRes = await srvAdapter.provisionProjectDb("events_db");
      expect(srvRes.connectionUrl).toBe(
        `mongodb+srv://events_db_usr:${encodeURIComponent(
          srvRes.password
        )}@cluster0.example.net/events_db?authSource=events_db`
      );
    });

    it("throws ValidationError on invalid JSON or non-object filter in browseData", async () => {
      const adapter = new MongoAdapter(
        makeServerConfig("mongodb", { databaseName: "app_db" })
      );

      await expect(
        adapter.browseData({
          database: "app_db",
          objectName: "users",
          filter: "{not valid json",
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        adapter.browseData({
          database: "app_db",
          objectName: "users",
          filter: '["not", "an", "object"]',
        })
      ).rejects.toThrow(ValidationError);
    });
  });

  describe("RedisAdapter", () => {
    it("uses looped multi-cursor SCAN (never KEYS *) until limit or cursor '0'", async () => {
      redisMocks.instance.scan
        .mockResolvedValueOnce(["42", ["user:1", "user:2"]])
        .mockResolvedValueOnce(["0", ["user:2", "user:3"]]); // includes duplicate

      const adapter = new RedisAdapter(makeServerConfig("redis"));
      const objects = await adapter.listObjects("2", {
        search: "user:*",
        count: 10,
      });

      expect(redisMocks.instance.select).toHaveBeenCalledWith(2);
      expect(redisMocks.instance.keys).not.toHaveBeenCalled();
      expect(redisMocks.instance.scan).toHaveBeenCalledTimes(2);
      expect(redisMocks.instance.scan).toHaveBeenNthCalledWith(
        1,
        "0",
        "MATCH",
        "user:*",
        "COUNT",
        100
      );
      expect(redisMocks.instance.scan).toHaveBeenNthCalledWith(
        2,
        "42",
        "MATCH",
        "user:*",
        "COUNT",
        100
      );
      expect(objects.map((o) => o.name)).toEqual(["user:1", "user:2", "user:3"]);
    });

    it("stops scanning once target limit is reached", async () => {
      redisMocks.instance.scan
        .mockResolvedValueOnce(["10", ["k1", "k2"]])
        .mockResolvedValueOnce(["20", ["k3", "k4"]]);

      const adapter = new RedisAdapter(makeServerConfig("redis"));
      const objects = await adapter.listObjects("0", { count: 2 });

      expect(redisMocks.instance.scan).toHaveBeenCalledTimes(1);
      expect(redisMocks.instance.keys).not.toHaveBeenCalled();
      expect(objects.map((o) => o.name)).toEqual(["k1", "k2"]);
    });

    it("blocks dangerous commands (SHUTDOWN, DEBUG, FLUSHALL)", async () => {
      const adapter = new RedisAdapter(makeServerConfig("redis"));
      for (const cmd of ["SHUTDOWN", "debug segfault", "FlushAll"]) {
        await expect(adapter.executeQuery(cmd)).rejects.toThrow(ValidationError);
      }
      expect(redisMocks.instance.call).not.toHaveBeenCalled();
    });

    it("parses INFO keyspace for logical databases 0..15", async () => {
      redisMocks.instance.info.mockResolvedValueOnce(
        "# Keyspace\r\ndb0:keys=14,expires=2,avg_ttl=5000\r\ndb5:keys=3,expires=0,avg_ttl=0\r\n"
      );

      const adapter = new RedisAdapter(makeServerConfig("redis"));
      const dbs = await adapter.listDatabases();

      expect(dbs).toHaveLength(16);
      expect(dbs[0]).toEqual({ name: "0", sizeBytes: 14, isSystem: false });
      expect(dbs[5]).toEqual({ name: "5", sizeBytes: 3, isSystem: false });
      expect(dbs[15]).toEqual({ name: "15", sizeBytes: 0, isSystem: false });
    });
  });
});
