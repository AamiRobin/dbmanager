import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME, signSession } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { closeDbForTesting, getDb } from "@/lib/db";
import { servers } from "@/lib/db/schema";

const mockCookieStore = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    set(name: string, value: string) {
      store.set(name, value);
    },
    clear() {
      store.clear();
    },
    get(name: string) {
      const value = store.get(name);
      return value === undefined ? undefined : { name, value };
    },
  };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => mockCookieStore.get(name),
  })),
}));

import {
  DELETE as historyDelete,
  GET as historyGet,
} from "@/app/api/history/route";
import {
  DELETE as serverDataDelete,
  GET as serverDataGet,
  PATCH as serverDataPatch,
  POST as serverDataPost,
} from "@/app/api/servers/[id]/data/route";
import {
  DELETE as serverDatabasesDelete,
  GET as serverDatabasesGet,
} from "@/app/api/servers/[id]/databases/route";
import { GET as serverObjectsGet } from "@/app/api/servers/[id]/objects/route";
import { POST as serverProvisionPost } from "@/app/api/servers/[id]/provision/route";
import { POST as serverQueryPost } from "@/app/api/servers/[id]/query/route";
import {
  DELETE as serverByIdDelete,
  GET as serverByIdGet,
  PATCH as serverByIdPatch,
} from "@/app/api/servers/[id]/route";
import { GET as serverSchemaGet } from "@/app/api/servers/[id]/schema/route";
import { POST as serverByIdTestPost } from "@/app/api/servers/[id]/test/route";
import {
  GET as serversGet,
  POST as serversPost,
} from "@/app/api/servers/route";
import { POST as serversTestPost } from "@/app/api/servers/test/route";
import {
  DELETE as snippetsDelete,
  GET as snippetsGet,
  POST as snippetsPost,
} from "@/app/api/snippets/route";

const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_SESSION_SECRET =
  "api-routes-test-session-secret-0123456789abcdef0123456789abcdef";

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers:
      body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("API Route Handlers Integration Tests (src/app/api/**)", () => {
  let tempDataDir: string;
  let tempSqliteFile: string;
  const envBackup = { ...process.env };

  beforeEach(async () => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbmanager-api-test-"));
    tempSqliteFile = path.join(tempDataDir, "target.db");

    const seed = new BetterSqlite3(tempSqliteFile);
    seed.exec(`
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT NOT NULL UNIQUE,
        price INTEGER NOT NULL
      );
    `);
    const insert = seed.prepare(
      "INSERT INTO products (sku, price) VALUES (?, ?)"
    );
    const seedTx = seed.transaction(() => {
      for (let i = 1; i <= 110; i++) {
        insert.run(`SKU-${String(i).padStart(3, "0")}`, i * 10);
      }
    });
    seedTx();
    seed.close();

    process.env.DATA_DIR = tempDataDir;
    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD_HASH = "unused";
    closeDbForTesting();
    mockCookieStore.clear();
  });

  afterEach(() => {
    closeDbForTesting();
    mockCookieStore.clear();
    process.env = { ...envBackup };
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  async function authenticate() {
    const token = await signSession("admin");
    mockCookieStore.set(SESSION_COOKIE_NAME, token);
  }

  it("rejects unauthenticated requests with 401 across all protected API routes", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const checks: Array<() => Promise<Response>> = [
      () => serversGet(),
      () => serversPost(jsonReq("http://localhost/api/servers", "POST", {})),
      () =>
        serversTestPost(
          jsonReq("http://localhost/api/servers/test", "POST", {})
        ),
      () =>
        serverByIdGet(
          jsonReq(`http://localhost/api/servers/${id}`, "GET"),
          ctx(id)
        ),
      () =>
        serverByIdPatch(
          jsonReq(`http://localhost/api/servers/${id}`, "PATCH", {}),
          ctx(id)
        ),
      () =>
        serverByIdDelete(
          jsonReq(`http://localhost/api/servers/${id}`, "DELETE"),
          ctx(id)
        ),
      () =>
        serverByIdTestPost(
          jsonReq(`http://localhost/api/servers/${id}/test`, "POST"),
          ctx(id)
        ),
      () =>
        serverDatabasesGet(
          jsonReq(`http://localhost/api/servers/${id}/databases`, "GET"),
          ctx(id)
        ),
      () =>
        serverDatabasesDelete(
          jsonReq(`http://localhost/api/servers/${id}/databases`, "DELETE", {}),
          ctx(id)
        ),
      () =>
        serverProvisionPost(
          jsonReq(`http://localhost/api/servers/${id}/provision`, "POST", {}),
          ctx(id)
        ),
      () =>
        serverObjectsGet(
          jsonReq(`http://localhost/api/servers/${id}/objects`, "GET"),
          ctx(id)
        ),
      () =>
        serverSchemaGet(
          jsonReq(
            `http://localhost/api/servers/${id}/schema?object=users`,
            "GET"
          ),
          ctx(id)
        ),
      () =>
        serverDataGet(
          jsonReq(
            `http://localhost/api/servers/${id}/data?objectName=users`,
            "GET"
          ),
          ctx(id)
        ),
      () =>
        serverDataPost(
          jsonReq(`http://localhost/api/servers/${id}/data`, "POST", {}),
          ctx(id)
        ),
      () =>
        serverDataPatch(
          jsonReq(`http://localhost/api/servers/${id}/data`, "PATCH", {}),
          ctx(id)
        ),
      () =>
        serverDataDelete(
          jsonReq(`http://localhost/api/servers/${id}/data`, "DELETE", {}),
          ctx(id)
        ),
      () =>
        serverQueryPost(
          jsonReq(`http://localhost/api/servers/${id}/query`, "POST", {}),
          ctx(id)
        ),
      () => historyGet(jsonReq("http://localhost/api/history", "GET")),
      () =>
        historyDelete(
          jsonReq("http://localhost/api/history?id=abc", "DELETE")
        ),
      () => snippetsGet(jsonReq("http://localhost/api/snippets", "GET")),
      () =>
        snippetsPost(jsonReq("http://localhost/api/snippets", "POST", {})),
      () =>
        snippetsDelete(
          jsonReq("http://localhost/api/snippets?id=abc", "DELETE")
        ),
    ];

    for (const invoke of checks) {
      const res = await invoke();
      expect(res.status).toBe(401);
    }
  });

  it("encrypts server secrets in SQLite and omits all secrets in /api/servers CRUD responses", async () => {
    await authenticate();

    const secretPassword = "pg-super-secret-password";
    const secretUri = `postgresql://admin:${secretPassword}@shared-pg:5432/main`;

    const createRes = await serversPost(
      jsonReq("http://localhost/api/servers", "POST", {
        name: "Shared Postgres",
        engine: "postgres",
        host: "shared-pg",
        port: 5432,
        username: "admin",
        password: secretPassword,
        connectionUri: secretUri,
        databaseName: "main",
        sslEnabled: false,
        isInternalDokploy: true,
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      server: Record<string, unknown>;
    };
    const serverId = String(createdBody.server.id);

    // Ensure response omits encrypted and plaintext secrets
    expect(createdBody.server.hasPassword).toBe(true);
    expect(createdBody.server.hasConnectionUri).toBe(true);
    expect("password" in createdBody.server).toBe(false);
    expect("connectionUri" in createdBody.server).toBe(false);
    expect("passwordEncrypted" in createdBody.server).toBe(false);
    expect("connectionUriEncrypted" in createdBody.server).toBe(false);
    expect(JSON.stringify(createdBody)).not.toContain(secretPassword);

    // Verify raw SQLite row stores AES-256-GCM encrypted ciphertext
    const db = getDb();
    const [rawRow] = db
      .select()
      .from(servers)
      .where(eq(servers.id, serverId))
      .all();
    expect(rawRow.passwordEncrypted?.startsWith("v1:")).toBe(true);
    expect(rawRow.connectionUriEncrypted?.startsWith("v1:")).toBe(true);
    expect(decryptSecret(rawRow.passwordEncrypted!)).toBe(secretPassword);
    expect(decryptSecret(rawRow.connectionUriEncrypted!)).toBe(secretUri);

    // GET list and GET by id omit secrets
    const listRes = await serversGet();
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(secretPassword);
    expect(listText).not.toContain("passwordEncrypted");

    const detailRes = await serverByIdGet(
      jsonReq(`http://localhost/api/servers/${serverId}`, "GET"),
      ctx(serverId)
    );
    expect(detailRes.status).toBe(200);
    expect(await detailRes.text()).not.toContain(secretPassword);

    // PATCH without password preserves existing encrypted secret
    const patchRes = await serverByIdPatch(
      jsonReq(`http://localhost/api/servers/${serverId}`, "PATCH", {
        name: "Renamed Postgres",
      }),
      ctx(serverId)
    );
    expect(patchRes.status).toBe(200);
    const patchedBody = (await patchRes.json()) as {
      server: { name: string; hasPassword: boolean };
    };
    expect(patchedBody.server.name).toBe("Renamed Postgres");
    expect(patchedBody.server.hasPassword).toBe(true);

    const [afterPatchRow] = db
      .select()
      .from(servers)
      .where(eq(servers.id, serverId))
      .all();
    expect(decryptSecret(afterPatchRow.passwordEncrypted!)).toBe(
      secretPassword
    );

    // DELETE removes server
    const delRes = await serverByIdDelete(
      jsonReq(`http://localhost/api/servers/${serverId}`, "DELETE"),
      ctx(serverId)
    );
    expect(delRes.status).toBe(200);
    expect(db.select().from(servers).all()).toHaveLength(0);
  });

  it("runs full end-to-end SQLite workflow across test, objects, schema, data CRUD, query->history, and snippets", async () => {
    await authenticate();

    const createRes = await serversPost(
      jsonReq("http://localhost/api/servers", "POST", {
        name: "Temp SQLite Target",
        engine: "sqlite",
        databaseName: tempSqliteFile,
      })
    );
    expect(createRes.status).toBe(201);
    const { server } = (await createRes.json()) as { server: { id: string } };
    const id = server.id;

    // 1. Test connection
    const testRes = await serverByIdTestPost(
      jsonReq(`http://localhost/api/servers/${id}/test`, "POST"),
      ctx(id)
    );
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as { ok: boolean; version?: string };
    expect(testBody.ok).toBe(true);
    expect(testBody.version).toMatch(/^\d+\.\d+/);

    // 2. List objects
    const objectsRes = await serverObjectsGet(
      jsonReq(`http://localhost/api/servers/${id}/objects`, "GET"),
      ctx(id)
    );
    expect(objectsRes.status).toBe(200);
    const objectsBody = (await objectsRes.json()) as {
      objects: Array<{ name: string }>;
    };
    expect(objectsBody.objects.map((o) => o.name)).toEqual(["products"]);

    // 3. Get schema
    const schemaRes = await serverSchemaGet(
      jsonReq(
        `http://localhost/api/servers/${id}/schema?object=products`,
        "GET"
      ),
      ctx(id)
    );
    expect(schemaRes.status).toBe(200);
    const schemaBody = (await schemaRes.json()) as {
      schema: { primaryKeyColumns: string[]; columns: Array<{ name: string }> };
    };
    expect(schemaBody.schema.primaryKeyColumns).toEqual(["id"]);
    expect(schemaBody.schema.columns.map((c) => c.name)).toEqual([
      "id",
      "sku",
      "price",
    ]);

    // 4. Browse data with row-cap clamping (default 100, limit=5000 -> clamped to 1000)
    const defaultBrowse = await serverDataGet(
      jsonReq(
        `http://localhost/api/servers/${id}/data?objectName=products`,
        "GET"
      ),
      ctx(id)
    );
    expect(defaultBrowse.status).toBe(200);
    const defaultData = (await defaultBrowse.json()) as {
      limit: number;
      rows: unknown[];
      totalCount: number;
    };
    expect(defaultData.limit).toBe(100);
    expect(defaultData.rows).toHaveLength(100);
    expect(defaultData.totalCount).toBe(110);

    const clampedBrowse = await serverDataGet(
      jsonReq(
        `http://localhost/api/servers/${id}/data?objectName=products&limit=5000`,
        "GET"
      ),
      ctx(id)
    );
    const clampedData = (await clampedBrowse.json()) as {
      limit: number;
      rows: unknown[];
    };
    expect(clampedData.limit).toBe(1000);
    expect(clampedData.rows).toHaveLength(110);

    // 5. Insert, Update, and Delete record (requiring confirmName === objectName)
    const insertRes = await serverDataPost(
      jsonReq(`http://localhost/api/servers/${id}/data`, "POST", {
        objectName: "products",
        data: { sku: "SKU-NEW", price: 999 },
      }),
      ctx(id)
    );
    expect(insertRes.status).toBe(201);
    const inserted = (await insertRes.json()) as {
      record: { rowid: number };
    };
    const newId = inserted.record.rowid;

    const patchDataRes = await serverDataPatch(
      jsonReq(`http://localhost/api/servers/${id}/data`, "PATCH", {
        objectName: "products",
        primaryKey: { id: newId },
        data: { price: 1234 },
      }),
      ctx(id)
    );
    expect(patchDataRes.status).toBe(200);

    const badDeleteRes = await serverDataDelete(
      jsonReq(`http://localhost/api/servers/${id}/data`, "DELETE", {
        objectName: "products",
        confirmName: "wrong_table",
        primaryKey: { id: newId },
      }),
      ctx(id)
    );
    expect(badDeleteRes.status).toBe(400);

    const okDeleteRes = await serverDataDelete(
      jsonReq(`http://localhost/api/servers/${id}/data`, "DELETE", {
        objectName: "products",
        confirmName: "products",
        primaryKey: { id: newId },
      }),
      ctx(id)
    );
    expect(okDeleteRes.status).toBe(200);
    expect(await okDeleteRes.json()).toEqual({ deletedCount: 1 });

    // 6. Execute query & verify persistence in /api/history
    const queryRes = await serverQueryPost(
      jsonReq(`http://localhost/api/servers/${id}/query`, "POST", {
        query: "SELECT COUNT(*) AS cnt FROM products",
      }),
      ctx(id)
    );
    expect(queryRes.status).toBe(200);
    const queryBody = (await queryRes.json()) as {
      rows: Array<{ cnt: number }>;
    };
    expect(queryBody.rows[0]?.cnt).toBe(110);

    const errQueryRes = await serverQueryPost(
      jsonReq(`http://localhost/api/servers/${id}/query`, "POST", {
        query: "SELECT * FROM nonexistent_table",
      }),
      ctx(id)
    );
    expect(errQueryRes.status).toBe(400);

    const histRes = await historyGet(
      jsonReq(`http://localhost/api/history?serverId=${id}`, "GET")
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as {
      history: Array<{ id: string; status: string; queryText: string }>;
    };
    expect(histBody.history).toHaveLength(2);
    expect(histBody.history.map((h) => h.status).sort()).toEqual([
      "error",
      "success",
    ]);

    const delHistRes = await historyDelete(
      jsonReq(`http://localhost/api/history?id=${histBody.history[0].id}`, "DELETE")
    );
    expect(delHistRes.status).toBe(200);

    // 7. Snippets CRUD
    const snipPostRes = await snippetsPost(
      jsonReq("http://localhost/api/snippets", "POST", {
        serverId: id,
        engine: "sqlite",
        title: "Count products",
        queryText: "SELECT COUNT(*) FROM products;",
      })
    );
    expect(snipPostRes.status).toBe(201);
    const snipBody = (await snipPostRes.json()) as { snippet: { id: string } };

    const snipGetRes = await snippetsGet(
      jsonReq(
        `http://localhost/api/snippets?serverId=${id}&engine=sqlite`,
        "GET"
      )
    );
    expect(snipGetRes.status).toBe(200);
    const snipList = (await snipGetRes.json()) as {
      snippets: Array<{ id: string; title: string }>;
    };
    expect(snipList.snippets).toHaveLength(1);
    expect(snipList.snippets[0]?.title).toBe("Count products");

    const snipDelRes = await snippetsDelete(
      jsonReq(`http://localhost/api/snippets?id=${snipBody.snippet.id}`, "DELETE")
    );
    expect(snipDelRes.status).toBe(200);
  });

  it("enforces DDL validation on drop/provision and rejects schema on unsupported engines", async () => {
    await authenticate();

    // Register a Postgres, MongoDB, Redis, and SQLite server
    const createServer = async (payload: Record<string, unknown>) => {
      const res = await serversPost(
        jsonReq("http://localhost/api/servers", "POST", payload)
      );
      const body = (await res.json()) as { server: { id: string } };
      return body.server.id;
    };

    const pgId = await createServer({
      name: "PG",
      engine: "postgres",
      host: "localhost",
      port: 5432,
    });
    const mongoId = await createServer({
      name: "Mongo",
      engine: "mongodb",
      host: "localhost",
      port: 27017,
    });
    const redisId = await createServer({
      name: "Redis",
      engine: "redis",
      host: "localhost",
      port: 6379,
    });
    const sqliteId = await createServer({
      name: "SQLite",
      engine: "sqlite",
      databaseName: tempSqliteFile,
    });

    // DELETE /api/servers/[id]/databases: mismatched confirmName -> 400
    const mismatchDrop = await serverDatabasesDelete(
      jsonReq(`http://localhost/api/servers/${pgId}/databases`, "DELETE", {
        databaseName: "app_db",
        confirmName: "other_db",
      }),
      ctx(pgId)
    );
    expect(mismatchDrop.status).toBe(400);

    // DELETE /api/servers/[id]/databases: invalid or reserved DDL identifier -> 400
    const invalidDrop = await serverDatabasesDelete(
      jsonReq(`http://localhost/api/servers/${pgId}/databases`, "DELETE", {
        databaseName: "Bad-DB!",
        confirmName: "Bad-DB!",
      }),
      ctx(pgId)
    );
    expect(invalidDrop.status).toBe(400);

    const reservedDrop = await serverDatabasesDelete(
      jsonReq(`http://localhost/api/servers/${pgId}/databases`, "DELETE", {
        databaseName: "postgres",
        confirmName: "postgres",
      }),
      ctx(pgId)
    );
    expect(reservedDrop.status).toBe(400);

    // POST /api/servers/[id]/provision: invalid projectName -> 400
    const badProvision = await serverProvisionPost(
      jsonReq(`http://localhost/api/servers/${pgId}/provision`, "POST", {
        projectName: "Invalid Project",
      }),
      ctx(pgId)
    );
    expect(badProvision.status).toBe(400);

    // POST /api/servers/[id]/provision: unsupported engine -> 400
    const sqliteProvision = await serverProvisionPost(
      jsonReq(`http://localhost/api/servers/${sqliteId}/provision`, "POST", {
        projectName: "valid_proj",
      }),
      ctx(sqliteId)
    );
    expect(sqliteProvision.status).toBe(400);

    // GET /api/servers/[id]/schema: 400 when !supportsStructure (MongoDB & Redis)
    const mongoSchema = await serverSchemaGet(
      jsonReq(
        `http://localhost/api/servers/${mongoId}/schema?object=users`,
        "GET"
      ),
      ctx(mongoId)
    );
    expect(mongoSchema.status).toBe(400);

    const redisSchema = await serverSchemaGet(
      jsonReq(
        `http://localhost/api/servers/${redisId}/schema?object=mykey`,
        "GET"
      ),
      ctx(redisId)
    );
    expect(redisSchema.status).toBe(400);
  });

  it("POST /api/servers/test falls back to stored encrypted connectionUri/password when serverId is provided", async () => {
    await authenticate();

    const createRes = await serversPost(
      jsonReq("http://localhost/api/servers", "POST", {
        name: "SQLite via Encrypted ConnectionUri",
        engine: "sqlite",
        connectionUri: tempSqliteFile,
        password: "stored-auth-token",
      })
    );
    expect(createRes.status).toBe(201);
    const { server } = (await createRes.json()) as { server: { id: string } };

    // Omit connectionUri, password, and databaseName in the test request;
    // route must hydrate stored encrypted connectionUri via serverId!
    const testRes = await serversTestPost(
      jsonReq("http://localhost/api/servers/test", "POST", {
        serverId: server.id,
        engine: "sqlite",
      })
    );
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as { ok: boolean; version?: string };
    expect(testBody.ok).toBe(true);
    expect(testBody.version).toMatch(/^\d+\.\d+/);
  });
});
