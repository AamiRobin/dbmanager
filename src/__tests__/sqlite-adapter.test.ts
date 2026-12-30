import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteAdapter } from "@/lib/adapters/sqlite";
import type { DatabaseAdapter, ServerConfig } from "@/lib/adapters/types";
import { ValidationError } from "@/lib/validators";

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    id: "sqlite-test-1",
    name: "Local SQLite",
    engine: "sqlite",
    databaseName: ":memory:",
    sslEnabled: false,
    ...overrides,
  };
}

describe("SqliteAdapter (src/lib/adapters/sqlite.ts)", () => {
  let tempDir: string;
  let dbFilePath: string;
  let openAdapters: SqliteAdapter[];

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbmanager-sqlite-test-"));
    dbFilePath = path.join(tempDir, "sample.db");
    openAdapters = [];

    const seed = new BetterSqlite3(dbFilePath);
    seed.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'member'
      );
      CREATE INDEX idx_users_name ON users(name);
      CREATE VIEW user_names AS SELECT id, name FROM users;

      INSERT INTO users (email, name, role) VALUES
        ('alice@example.com', 'Alice', 'admin'),
        ('bob@example.com', 'Bob', 'member'),
        ('carol@example.com', 'Carol', 'editor');

      CREATE TABLE items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL
      );
    `);

    const insertItem = seed.prepare("INSERT INTO items (label) VALUES (?)");
    const insertMany = seed.transaction((count: number) => {
      for (let i = 1; i <= count; i++) {
        insertItem.run(`item-${String(i).padStart(3, "0")}`);
      }
    });
    insertMany(120);
    seed.close();
  });

  afterEach(async () => {
    for (const adapter of openAdapters) {
      await adapter.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function track(adapter: SqliteAdapter): SqliteAdapter {
    openAdapters.push(adapter);
    return adapter;
  }

  it("rejects nonexistent local file path without creating it ({ fileMustExist: true })", async () => {
    const missingPath = path.join(tempDir, "does-not-exist.db");
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: missingPath }))
    );

    const res = await adapter.testConnection();
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    expect(fs.existsSync(missingPath)).toBe(false);
  });

  it("connects to temp SQLite file and :memory: and reports version", async () => {
    const fileAdapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );
    const fileRes = await fileAdapter.testConnection();
    expect(fileRes.ok).toBe(true);
    expect(fileRes.version).toMatch(/^\d+\.\d+/);
    expect(fileRes.latencyMs).toBeGreaterThanOrEqual(0);

    const memAdapter = track(
      new SqliteAdapter(makeConfig({ databaseName: ":memory:" }))
    );
    const memRes = await memAdapter.testConnection();
    expect(memRes.ok).toBe(true);
    expect(memRes.version).toMatch(/^\d+\.\d+/);

    expect(await fileAdapter.listDatabases()).toEqual([
      { name: dbFilePath, isSystem: false },
    ]);
  });

  it("rejects unsupported operations (provisionProjectDb, deleteDatabase)", async () => {
    const adapter: DatabaseAdapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );
    await expect(adapter.provisionProjectDb("proj_a")).rejects.toThrow(
      ValidationError
    );
    await expect(adapter.deleteDatabase("users")).rejects.toThrow(
      ValidationError
    );
  });

  it("lists tables and views with search and count filters while excluding sqlite_* internals", async () => {
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );

    const all = await adapter.listObjects();
    expect(all.map((o) => [o.name, o.type])).toEqual([
      ["items", "table"],
      ["user_names", "view"],
      ["users", "table"],
    ]);

    const filtered = await adapter.listObjects(undefined, { search: "user" });
    expect(filtered.map((o) => o.name)).toEqual(["user_names", "users"]);

    const limited = await adapter.listObjects(undefined, { count: 1 });
    expect(limited).toHaveLength(1);
  });

  it("inspects table schema (columns, PKs, indexes, defaults, nullability)", async () => {
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );

    const schema = await adapter.getObjectSchema("users");
    expect(schema.objectName).toBe("users");
    expect(schema.primaryKeyColumns).toEqual(["id"]);

    expect(schema.columns).toEqual([
      {
        name: "id",
        dataType: "INTEGER",
        nullable: false,
        isPrimaryKey: true,
        defaultValue: null,
      },
      {
        name: "email",
        dataType: "TEXT",
        nullable: false,
        isPrimaryKey: false,
        defaultValue: null,
      },
      {
        name: "name",
        dataType: "TEXT",
        nullable: false,
        isPrimaryKey: false,
        defaultValue: null,
      },
      {
        name: "role",
        dataType: "TEXT",
        nullable: true,
        isPrimaryKey: false,
        defaultValue: "'member'",
      },
    ]);

    const idxNames = schema.indexes.map((i) => i.name);
    expect(idxNames).toContain("idx_users_name");
    const uniqueIdx = schema.indexes.find((i) => i.unique);
    expect(uniqueIdx?.columns).toEqual(["email"]);
  });

  it("browses data with pagination, sorting, quick filter, and row-cap clamping", async () => {
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );

    // Default limit = 100 on 120 rows
    const defaultPage = await adapter.browseData({ objectName: "items" });
    expect(defaultPage.limit).toBe(100);
    expect(defaultPage.totalCount).toBe(120);
    expect(defaultPage.rows).toHaveLength(100);
    expect(defaultPage.page).toBe(1);

    // Page 2 with limit 10, sorted descending
    const page2 = await adapter.browseData({
      objectName: "items",
      page: 2,
      limit: 10,
      sortBy: "id",
      sortDir: "desc",
    });
    expect(page2.rows).toHaveLength(10);
    expect(page2.rows[0]?.id).toBe(110);
    expect(page2.rows[9]?.id).toBe(101);

    // Quick filter
    const filtered = await adapter.browseData({
      objectName: "users",
      filter: "carol",
    });
    expect(filtered.totalCount).toBe(1);
    expect(filtered.rows[0]?.email).toBe("carol@example.com");

    // Clamp limit bounds (0 -> 1, 5000 -> 1000)
    const minLimit = await adapter.browseData({
      objectName: "items",
      limit: 0,
    });
    expect(minLimit.limit).toBe(1);
    expect(minLimit.rows).toHaveLength(1);

    const maxLimit = await adapter.browseData({
      objectName: "items",
      limit: 5000,
    });
    expect(maxLimit.limit).toBe(1000);
    expect(maxLimit.rows).toHaveLength(120);
  });

  it("executes SELECT with row-cap truncation and writes/DDL via stmt.run() + timeout pragma", async () => {
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: dbFilePath }))
    );

    // 120 rows > default limit 100 => truncated: true
    const selectRes = await adapter.executeQuery("SELECT * FROM items");
    expect(selectRes.commandType).toBe("SELECT");
    expect(selectRes.rowCount).toBe(100);
    expect(selectRes.truncated).toBe(true);
    expect(selectRes.rows).toHaveLength(100);
    expect(selectRes.columns).toEqual(["id", "label"]);

    // 120 rows <= explicit limit 200 => truncated: false
    const fullRes = await adapter.executeQuery("SELECT * FROM items", {
      limit: 200,
    });
    expect(fullRes.truncated).toBe(false);
    expect(fullRes.rowCount).toBe(120);

    // Non-reader INSERT via stmt.run()
    const insertRes = await adapter.executeQuery(
      "INSERT INTO users (email, name, role) VALUES ('dave@example.com', 'Dave', 'viewer')"
    );
    expect(insertRes.commandType).toBe("COMMAND");
    expect(insertRes.rowCount).toBe(1);
    expect(insertRes.message).toContain("Changes: 1");

    // Multi-statement script
    const scriptRes = await adapter.executeQuery(`
      CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT);
      INSERT INTO notes (body) VALUES ('hello');
    `);
    expect(scriptRes.commandType).toBe("SCRIPT");

    // Timeout configuration is clamped and applied via PRAGMA busy_timeout
    const pragmaRes = await adapter.executeQuery("PRAGMA busy_timeout", {
      timeoutMs: 2500,
    });
    expect(pragmaRes.rows[0]?.timeout).toBe(2500);
  });

  it("supports insertRecord, updateRecord, deleteRecord, and clean close on :memory:", async () => {
    const adapter = track(
      new SqliteAdapter(makeConfig({ databaseName: ":memory:" }))
    );

    await adapter.executeQuery(
      "CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, done INTEGER DEFAULT 0)"
    );

    const inserted = await adapter.insertRecord(
      { objectName: "tasks" },
      { title: "Write tests", done: 0 }
    );
    expect(inserted.rowid).toBe(1);
    expect(inserted.title).toBe("Write tests");

    const updated = await adapter.updateRecord(
      { objectName: "tasks" },
      { id: 1 },
      { done: 1 }
    );
    expect(updated).toEqual({ id: 1, done: 1 });

    const check = await adapter.browseData({ objectName: "tasks" });
    expect(check.rows).toEqual([{ id: 1, title: "Write tests", done: 1 }]);

    const deleted = await adapter.deleteRecord(
      { objectName: "tasks" },
      { id: 1 }
    );
    expect(deleted).toEqual({ deletedCount: 1 });

    const afterDelete = await adapter.browseData({ objectName: "tasks" });
    expect(afterDelete.rows).toEqual([]);

    await adapter.close();
    // Subsequent close should be idempotent
    await expect(adapter.close()).resolves.toBeUndefined();
  });
});
