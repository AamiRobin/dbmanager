import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteAdapter } from "@/lib/adapters/sqlite";
import {
  generateDatabaseDump,
  restoreDatabaseContent,
} from "@/lib/backups";
import {
  buildAddColumnSql,
  buildCreateTableSql,
  buildDropTableSql,
} from "@/lib/ddl";
import { hasCriticalLintFindings, lintQuery } from "@/lib/query-linter";
import { buildS3ObjectUrl, signS3Request } from "@/lib/s3";
import { isValidCronExpression, matchesCronExpression } from "@/lib/scheduler";
import { buildConnectionSnippets } from "@/lib/snippets";
import { RedisAdapter } from "@/lib/adapters/redis";
import { ValidationError } from "@/lib/validators";

describe("New Pro Features (Linter, DDL, FK Graph, Backups, S3, Snippets)", () => {
  describe("Pre-Flight Query Safety Linter", () => {
    it("flags destructive SQL, Redis, and MongoDB queries as critical", () => {
      const f1 = lintQuery("postgres", "DELETE FROM users;");
      expect(hasCriticalLintFindings(f1)).toBe(true);
      expect(f1.some((f) => f.code === "SQL_DELETE_NO_WHERE")).toBe(true);

      const f2 = lintQuery("mariadb", "UPDATE accounts SET balance = 0;");
      expect(hasCriticalLintFindings(f2)).toBe(true);
      expect(f2.some((f) => f.code === "SQL_UPDATE_NO_WHERE")).toBe(true);

      const f3 = lintQuery("postgres", "DROP TABLE invoices;");
      expect(hasCriticalLintFindings(f3)).toBe(true);

      const f4 = lintQuery("redis", "FLUSHALL");
      expect(hasCriticalLintFindings(f4)).toBe(true);

      const f5 = lintQuery(
        "mongodb",
        JSON.stringify({ collection: "users", operation: "deleteMany", filter: {} })
      );
      expect(hasCriticalLintFindings(f5)).toBe(true);
    });

    it("passes safe queries with zero critical findings", () => {
      expect(
        hasCriticalLintFindings(
          lintQuery("postgres", "SELECT * FROM users WHERE id = 1;")
        )
      ).toBe(false);
      expect(
        hasCriticalLintFindings(
          lintQuery("postgres", "DELETE FROM users WHERE id = 42;")
        )
      ).toBe(false);
      expect(
        hasCriticalLintFindings(lintQuery("redis", "SCAN 0 MATCH user:*"))
      ).toBe(false);
    });
  });

  describe("Visual DDL Builder", () => {
    it("generates properly quoted engine-specific CREATE/ALTER/DROP SQL", () => {
      const pgSql = buildCreateTableSql({
        engine: "postgres",
        tableName: "invoices",
        schema: "public",
        columns: [
          { name: "id", type: "SERIAL", primaryKey: true, nullable: false },
          { name: "amount", type: "NUMERIC(10,2)", nullable: false, defaultValue: "0" },
        ],
      });
      expect(pgSql).toContain('CREATE TABLE "public"."invoices"');
      expect(pgSql).toContain('PRIMARY KEY ("id")');

      const mariaSql = buildAddColumnSql({
        engine: "mariadb",
        tableName: "invoices",
        column: { name: "status", type: "VARCHAR(32)", nullable: false, defaultValue: "draft" },
      });
      expect(mariaSql).toBe(
        "ALTER TABLE `invoices` ADD COLUMN `status` VARCHAR(32) NOT NULL DEFAULT 'draft';"
      );

      const dropSql = buildDropTableSql({ engine: "sqlite", tableName: "invoices" });
      expect(dropSql).toBe('DROP TABLE "invoices";');
    });

    it("rejects SQL injection attempts in table names and column types", () => {
      expect(() =>
        buildCreateTableSql({
          engine: "postgres",
          tableName: "users; DROP TABLE x",
          columns: [{ name: "id", type: "INTEGER" }],
        })
      ).toThrow(ValidationError);

      expect(() =>
        buildAddColumnSql({
          engine: "sqlite",
          tableName: "users",
          column: { name: "bio", type: "TEXT; DROP TABLE users--" },
        })
      ).toThrow(ValidationError);
    });
  });

  describe("S3 / Cloudflare R2 SigV4 Signing", () => {
    it("builds path-style R2 URLs and AWS SigV4 Authorization headers", () => {
      const url = buildS3ObjectUrl(
        {
          bucket: "dokploy-backups",
          region: "auto",
          endpoint: "https://acct.r2.cloudflarestorage.com",
          accessKeyId: "AKIA_TEST",
          secretAccessKey: "SECRET_TEST",
        },
        "dbmanager/app_2026.sql"
      );
      expect(url.toString()).toBe(
        "https://acct.r2.cloudflarestorage.com/dokploy-backups/dbmanager/app_2026.sql"
      );

      const headers = signS3Request({
        method: "PUT",
        url,
        region: "auto",
        accessKeyId: "AKIA_TEST",
        secretAccessKey: "SECRET_TEST",
        payload: "SELECT 1;",
        contentType: "application/sql",
        now: new Date("2026-12-30T00:00:00.000Z"),
      });
      expect(headers.Authorization).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIA_TEST\/20261230\/auto\/s3\/aws4_request, SignedHeaders=.*Signature=[0-9a-f]{64}$/
      );
    });
  });

  describe("Connection Snippets", () => {
    it("builds .env, Prisma, Drizzle, and CLI snippets per engine", () => {
      const snips = buildConnectionSnippets({
        engine: "postgres",
        connectionUrl: "postgresql://app_usr:pass@shared-pg:5432/app_db",
        databaseName: "app_db",
        username: "app_usr",
      });
      expect(snips.envSnippet).toContain("DATABASE_URL=");
      expect(snips.prismaSnippet).toContain('provider = "postgresql"');
      expect(snips.drizzleSnippet).toContain("drizzle-orm/node-postgres");
      expect(snips.cliCommand).toContain("psql ");
    });
  });

  describe("SQLite FK Introspection & Full Dump/Restore Round-Trip", () => {
    let tmpDir: string;
    let srcDbPath: string;
    let dstDbPath: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbm-feat-test-"));
      srcDbPath = path.join(tmpDir, "source.sqlite");
      dstDbPath = path.join(tmpDir, "restored.sqlite");

      const db = new BetterSqlite3(srcDbPath);
      db.exec(`
        CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE members (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id), email TEXT NOT NULL);
        INSERT INTO teams (id, name) VALUES (1, 'Platform'), (2, 'Infra');
        INSERT INTO members (id, team_id, email) VALUES (10, 1, 'alice@local'), (11, 2, 'bob@local');
      `);
      db.close();

      // Create empty target SQLite file
      const empty = new BetterSqlite3(dstDbPath);
      empty.close();
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("introspects foreign keys and performs full SQL dump + restore round-trip", async () => {
      const srcConfig = {
        id: "src",
        name: "Source SQLite",
        engine: "sqlite" as const,
        databaseName: srcDbPath,
        sslEnabled: false,
      };
      const srcAdapter = new SqliteAdapter(srcConfig);

      const fks = await srcAdapter.listForeignKeys();
      expect(fks).toHaveLength(1);
      expect(fks[0]).toMatchObject({
        fromTable: "members",
        fromColumn: "team_id",
        toTable: "teams",
        toColumn: "id",
      });

      const dump = await generateDatabaseDump({
        adapter: srcAdapter,
        serverConfig: srcConfig,
        format: "sql",
      });
      await srcAdapter.close();

      expect(dump.tableCount).toBe(2);
      expect(dump.rowCount).toBe(4);
      expect(dump.content).toContain("CREATE TABLE IF NOT EXISTS");
      expect(dump.content).toContain("INSERT INTO");

      const dstConfig = {
        id: "dst",
        name: "Restored SQLite",
        engine: "sqlite" as const,
        databaseName: dstDbPath,
        sslEnabled: false,
      };
      const dstAdapter = new SqliteAdapter(dstConfig);
      const restoreRes = await restoreDatabaseContent({
        adapter: dstAdapter,
        serverConfig: dstConfig,
        format: "sql",
        content: dump.content,
      });
      expect(restoreRes.failedCount).toBe(0);
      expect(restoreRes.executedCount).toBeGreaterThanOrEqual(6);

      const membersRes = await dstAdapter.browseData({
        objectName: "members",
        page: 1,
        limit: 50,
      });
      await dstAdapter.close();

      expect(membersRes.rows).toHaveLength(2);
      expect(membersRes.rows[0].email).toBe("alice@local");
    });

    it("topologically orders parent tables before child tables in dumps regardless of alphabetical order", async () => {
      const fkDbPath = path.join(tmpDir, "fk_order.sqlite");
      const db = new BetterSqlite3(fkDbPath);
      db.exec(`
        CREATE TABLE z_orgs (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE a_invoices (id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES z_orgs(id), total INTEGER);
        INSERT INTO z_orgs VALUES (1, 'Acme');
        INSERT INTO a_invoices VALUES (100, 1, 500);
      `);
      db.close();

      const cfg = {
        id: "fk-src",
        name: "FK Order SQLite",
        engine: "sqlite" as const,
        databaseName: fkDbPath,
        sslEnabled: false,
      };
      const adapter = new SqliteAdapter(cfg);
      const dump = await generateDatabaseDump({
        adapter,
        serverConfig: cfg,
        format: "sql",
      });
      await adapter.close();

      const orgPos = dump.content.indexOf("CREATE TABLE IF NOT EXISTS z_orgs");
      const invPos = dump.content.indexOf("CREATE TABLE IF NOT EXISTS a_invoices");
      expect(orgPos).toBeGreaterThan(-1);
      expect(invPos).toBeGreaterThan(orgPos);
      expect(dump.truncated).toBe(false);
    });
  });

  describe("Cron Scheduler Matcher & Redis Type Safety (Loop 2)", () => {
    it("evaluates 5-field UTC cron expressions accurately", () => {
      const utcDate = new Date("2026-12-30T02:15:00.000Z"); // Wednesday (3)
      expect(matchesCronExpression("15 2 * * *", utcDate)).toBe(true);
      expect(matchesCronExpression("*/15 2 * * 3", utcDate)).toBe(true);
      expect(matchesCronExpression("0 2 * * *", utcDate)).toBe(false);
      expect(matchesCronExpression("15 2 * * 1-5", utcDate)).toBe(true);
      expect(matchesCronExpression("15 2 * * 0", utcDate)).toBe(false);
      expect(matchesCronExpression("15 2 * * 1-7", utcDate)).toBe(true);
      expect(matchesCronExpression("15 2 * * 0-7", utcDate)).toBe(true);
      expect(matchesCronExpression("15 2 * * 7", new Date("2026-12-27T02:15:00.000Z"))).toBe(true);
      expect(isValidCronExpression("0 2 * * 1-7")).toBe(true);
      expect(isValidCronExpression("99 99 99 99 99")).toBe(false);
      expect(isValidCronExpression("*/0 * * * *")).toBe(false);
    });

    it("refuses to overwrite non-string/non-hash Redis keys via upsertKey", async () => {
      const redis = new RedisAdapter({
        id: "r1",
        name: "Redis",
        engine: "redis",
        host: "127.0.0.1",
        port: 6379,
        sslEnabled: false,
      });
      // Inject a mock client so we don't dial network
      (redis as unknown as { client: { select: () => Promise<string> } }).client = {
        select: async () => "OK",
      };
      await expect(
        redis.insertRecord(
          { database: "0", objectName: "mylist" },
          { key: "mylist", type: "list", value: "oops" }
        )
      ).rejects.toThrow(ValidationError);
      await expect(
        redis.insertRecord(
          { database: "0", objectName: "mykey" },
          { key: "mykey", type: "string", value: "ok", ttl: "not-a-number" }
        )
      ).rejects.toThrow(ValidationError);
    });
  });
});
