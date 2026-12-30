import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "@/lib/adapters/types";

const pgMocks = vi.hoisted(() => {
  const executedSql: string[] = [];
  const clientQuery = vi.fn(async (sql: string) => {
    executedSql.push(sql);
    if (
      /^\s*SELECT\s+\*\s+FROM\s*\(\s*WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE|MERGE)\b/i.test(
        sql
      )
    ) {
      throw new Error('syntax error at or near "INSERT"');
    }
    if (/^\s*WITH\b[\s\S]*\bINSERT\b/i.test(sql)) {
      return {
        rows: [{ id: 1, name: "cte_item" }],
        fields: [{ name: "id" }, { name: "name" }],
        rowCount: 1,
        command: "INSERT",
      };
    }
    return {
      rows: [{ id: 1 }],
      fields: [{ name: "id" }],
      rowCount: 1,
      command: "SELECT",
    };
  });
  const poolQuery = vi.fn(async () => ({ rows: [], fields: [], rowCount: 0 }));
  const endMock = vi.fn(async () => {});

  const Pool = vi.fn(function () {
    return {
      query: poolQuery,
      connect: vi.fn(async () => ({
        query: clientQuery,
        release: vi.fn(),
      })),
      end: endMock,
      on: vi.fn(),
    };
  });

  return {
    Pool,
    clientQuery,
    executedSql,
    reset() {
      executedSql.length = 0;
      clientQuery.mockClear();
      poolQuery.mockClear();
      endMock.mockClear();
      Pool.mockClear();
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

const mongoMocks = vi.hoisted(() => {
  let listDatabasesImpl: () => Promise<{
    databases: Array<{ name: string; sizeOnDisk?: number }>;
  }> = async () => ({ databases: [] });

  const MongoClient = vi.fn(function () {
    const clientObj = {
      connect: vi.fn(async () => clientObj),
      close: vi.fn(async () => {}),
      db: vi.fn(() => ({
        admin: () => ({
          listDatabases: vi.fn(() => listDatabasesImpl()),
        }),
      })),
    };
    return clientObj;
  });

  return {
    MongoClient,
    setListDatabasesImpl(
      fn: () => Promise<{
        databases: Array<{ name: string; sizeOnDisk?: number }>;
      }>
    ) {
      listDatabasesImpl = fn;
    },
    reset() {
      MongoClient.mockClear();
      listDatabasesImpl = async () => ({ databases: [] });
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
  const allKeys = Array.from(
    { length: 160 },
    (_, i) => `user:${String(i).padStart(3, "0")}`
  );

  const instance = {
    status: "ready",
    on: vi.fn(),
    connect: vi.fn(async () => {}),
    select: vi.fn(async () => "OK"),
    scan: vi.fn(async (cursor: string) => {
      if (cursor === "0") {
        return ["100", allKeys.slice(0, 100)] as [string, string[]];
      }
      if (cursor === "100") {
        return ["0", allKeys.slice(100, 160)] as [string, string[]];
      }
      return ["0", []] as [string, string[]];
    }),
    pipeline: vi.fn(() => {
      const queued: string[] = [];
      return {
        type(k: string) {
          queued.push(k);
        },
        ttl() {},
        exec: vi.fn(async () =>
          queued.flatMap(() => [
            [null, "string"],
            [null, -1],
          ])
        ),
      };
    }),
    get: vi.fn(async () => "val"),
    quit: vi.fn(async () => "OK"),
    disconnect: vi.fn(),
  };

  const Redis = vi.fn(function () {
    return instance;
  });

  return {
    Redis,
    instance,
    reset() {
      Redis.mockClear();
      instance.scan.mockClear();
    },
  };
});

vi.mock("ioredis", () => ({
  default: redisMocks.Redis,
}));

import { MongoAdapter } from "@/lib/adapters/mongodb";
import { PostgresAdapter } from "@/lib/adapters/postgres";
import { RedisAdapter } from "@/lib/adapters/redis";
import { sanitizeRedirectTarget, signSession } from "@/lib/auth";
import { proxy } from "@/proxy";

function makePgConfig(): ServerConfig {
  return {
    id: "srv-pg-reg",
    name: "Postgres Regression",
    engine: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    password: "pw",
    databaseName: "app_db",
    sslEnabled: false,
  };
}

describe("Regression Tests (Reviewer + Gate 2)", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    process.env.SESSION_SECRET =
      "regression-session-secret-0123456789abcdef0123456789";
    pgMocks.reset();
    mongoMocks.reset();
    redisMocks.reset();
  });

  afterEach(() => {
    process.env = { ...envBackup };
  });

  it("PostgresAdapter.executeQuery places newline before ') AS _dbm_sub' when SELECT ends with a '--' comment", async () => {
    const adapter = new PostgresAdapter(makePgConfig());

    await adapter.executeQuery("SELECT id FROM items -- trailing comment", {
      limit: 50,
    });

    const wrappedQuery = pgMocks.executedSql.find((sql) =>
      sql.includes("_dbm_sub")
    );
    expect(wrappedQuery).toBeDefined();
    expect(wrappedQuery).toContain(
      "SELECT * FROM (SELECT id FROM items -- trailing comment\n) AS _dbm_sub LIMIT 51"
    );
    expect(wrappedQuery).not.toContain("-- trailing comment)");
  });

  it("PostgresAdapter.executeQuery handles trailing '--' comment with trailing semicolon", async () => {
    const adapter = new PostgresAdapter(makePgConfig());

    await adapter.executeQuery("SELECT id FROM items\n-- end of query;", {
      limit: 25,
    });

    const wrappedQuery = pgMocks.executedSql.find((sql) =>
      sql.includes("_dbm_sub")
    );
    expect(wrappedQuery).toBeDefined();
    expect(wrappedQuery).toContain("\n) AS _dbm_sub LIMIT 26");
  });

  it("BUG-1: sanitizeRedirectTarget and proxy() reject ASCII control-whitespace open redirects like /\\t/evil.com", async () => {
    for (const payload of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com"]) {
      expect(sanitizeRedirectTarget(payload)).toBe("/");
    }

    const token = await signSession("admin");
    const req = new NextRequest(
      "http://localhost:3000/login?from=%2F%09%2Fevil.com",
      {
        headers: {
          cookie: `dbm_session=${token}`,
        },
      }
    );
    const res = await proxy(req);
    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    expect(new URL(location!).origin).toBe("http://localhost:3000");
  });

  it("BUG-2: PostgresAdapter.executeQuery does not wrap writable CTEs (WITH ... INSERT/UPDATE/DELETE) in SELECT * FROM (...)", async () => {
    const adapter = new PostgresAdapter(makePgConfig());

    const res = await adapter.executeQuery(
      "WITH src AS (SELECT 'cte_item' AS name) INSERT INTO items (name) SELECT name FROM src RETURNING id, name;"
    );

    expect(res.rowCount).toBe(1);
    expect(res.rows).toEqual([{ id: 1, name: "cte_item" }]);
    expect(
      pgMocks.executedSql.some((s) => s.includes("AS _dbm_sub"))
    ).toBe(false);
  });

  it("BUG-3: RedisAdapter.browseData cursor pagination does not drop keys when SCAN batch exceeds limit", async () => {
    const adapter = new RedisAdapter({
      id: "redis-reg",
      name: "Redis Regression",
      engine: "redis",
      host: "127.0.0.1",
      port: 6379,
      sslEnabled: false,
    });

    const visited = new Set<string>();
    let cursor: string | undefined = "0";
    let guard = 0;

    while (cursor !== undefined && guard < 20) {
      const page = await adapter.browseData({
        database: "0",
        objectName: "*",
        prefix: "user:",
        limit: 50,
        cursor,
      });
      for (const row of page.rows) {
        visited.add(String(row.key));
      }
      cursor = page.nextCursor;
      guard++;
    }

    expect(visited.size).toBe(160);
  });

  it("BUG-4: MongoAdapter.listDatabases falls back to defaultDatabase when scoped user receives empty listDatabases", async () => {
    mongoMocks.setListDatabasesImpl(async () => ({ databases: [] }));

    const adapter = new MongoAdapter({
      id: "mongo-reg-empty",
      name: "Mongo Scoped",
      engine: "mongodb",
      connectionUri:
        "mongodb://proj_beta_usr:secret@127.0.0.1:27017/proj_beta?authSource=proj_beta",
      sslEnabled: false,
    });

    const dbs = await adapter.listDatabases();
    expect(dbs.map((d) => d.name)).toContain("proj_beta");
  });

  it("BUG-5: MongoAdapter extracts defaultDatabase from multi-host replica-set connection URIs", async () => {
    mongoMocks.setListDatabasesImpl(async () => {
      const err = new Error(
        "not authorized on admin to execute command { listDatabases: 1 }"
      );
      (err as Error & { code?: number }).code = 13;
      throw err;
    });

    const adapter = new MongoAdapter({
      id: "mongo-reg-seed",
      name: "Mongo Seedlist",
      engine: "mongodb",
      connectionUri:
        "mongodb://app_usr:secret@host1:27017,host2:27017/orders_db?replicaSet=rs0&authSource=orders_db",
      sslEnabled: false,
    });

    const dbs = await adapter.listDatabases();
    expect(dbs.map((d) => d.name)).toEqual(["orders_db"]);
  });
});
