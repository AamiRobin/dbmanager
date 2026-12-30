import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import { closeDbForTesting, getDb, getDbPath } from "@/lib/db";
import {
  queryHistory,
  savedSnippets,
  servers,
  toPublicServer,
} from "@/lib/db/schema";

const TEST_ENCRYPTION_KEY =
  "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

describe("SQLite Drizzle Metadata Store (src/lib/db)", () => {
  let tempDir: string;
  const originalDataDir = process.env.DATA_DIR;
  const originalEncryptionKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbmanager-meta-test-"));
    process.env.DATA_DIR = tempDir;
    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    closeDbForTesting();
  });

  afterEach(() => {
    closeDbForTesting();
    if (originalDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = originalDataDir;
    }
    if (originalEncryptionKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = originalEncryptionKey;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("initializes app.db lazily in DATA_DIR with all required tables", () => {
    const db = getDb();
    expect(getDbPath()).toBe(path.join(tempDir, "app.db"));
    expect(fs.existsSync(getDbPath())).toBe(true);

    expect(db.select().from(servers).all()).toEqual([]);
    expect(db.select().from(queryHistory).all()).toEqual([]);
    expect(db.select().from(savedSnippets).all()).toEqual([]);
  });

  it("persists servers, query_history, and saved_snippets and cascades deletes on server removal", () => {
    const db = getDb();
    const now = Date.now();
    const serverId = "srv-test-001";

    db.insert(servers)
      .values({
        id: serverId,
        name: "Dokploy Shared Postgres",
        engine: "postgres",
        host: "shared-postgres-abcd",
        port: 5432,
        username: "postgres",
        passwordEncrypted: encryptSecret("super-secret-db-pass"),
        connectionUriEncrypted: encryptSecret(
          "postgresql://postgres:super-secret-db-pass@shared-postgres-abcd:5432/postgres"
        ),
        databaseName: "postgres",
        sslEnabled: false,
        isInternalDokploy: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(queryHistory)
      .values({
        id: "hist-001",
        serverId,
        databaseName: "postgres",
        queryText: "SELECT 1;",
        durationMs: 12,
        rowCount: 1,
        status: "success",
        errorMessage: null,
        executedAt: now,
      })
      .run();

    db.insert(savedSnippets)
      .values([
        {
          id: "snip-server-001",
          serverId,
          engine: "postgres",
          title: "Check active connections",
          description: "List pg_stat_activity",
          queryText: "SELECT * FROM pg_stat_activity;",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "snip-global-001",
          serverId: null,
          engine: "postgres",
          title: "Global snippet",
          description: null,
          queryText: "SELECT version();",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    expect(db.select().from(servers).all()).toHaveLength(1);
    expect(db.select().from(queryHistory).all()).toHaveLength(1);
    expect(db.select().from(savedSnippets).all()).toHaveLength(2);

    // Delete the server -> query_history and server-scoped snippets must cascade delete;
    // global snippet (serverId = null) must remain intact.
    db.delete(servers).where(eq(servers.id, serverId)).run();

    expect(db.select().from(servers).all()).toHaveLength(0);
    expect(db.select().from(queryHistory).all()).toHaveLength(0);
    const remainingSnippets = db.select().from(savedSnippets).all();
    expect(remainingSnippets).toHaveLength(1);
    expect(remainingSnippets[0]?.id).toBe("snip-global-001");
  });

  it("toPublicServer omits passwordEncrypted and connectionUriEncrypted and exposes boolean flags", () => {
    const db = getDb();
    const now = Date.now();

    db.insert(servers)
      .values({
        id: "srv-redact-001",
        name: "Prod Redis",
        engine: "redis",
        host: "redis-internal",
        port: 6379,
        username: "default",
        passwordEncrypted: encryptSecret("redis-secret"),
        connectionUriEncrypted: null,
        databaseName: "0",
        sslEnabled: true,
        isInternalDokploy: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const [row] = db
      .select()
      .from(servers)
      .where(eq(servers.id, "srv-redact-001"))
      .all();
    expect(row).toBeDefined();

    const pub = toPublicServer(row!);
    expect(pub).toEqual({
      id: "srv-redact-001",
      name: "Prod Redis",
      engine: "redis",
      host: "redis-internal",
      port: 6379,
      username: "default",
      hasPassword: true,
      hasConnectionUri: false,
      databaseName: "0",
      sslEnabled: true,
      isInternalDokploy: true,
      readOnly: false,
      createdAt: now,
      updatedAt: now,
    });

    expect("passwordEncrypted" in pub).toBe(false);
    expect("connectionUriEncrypted" in pub).toBe(false);
    expect("password" in pub).toBe(false);
    expect("connectionUri" in pub).toBe(false);
    expect(JSON.stringify(pub)).not.toContain("redis-secret");
  });
});
