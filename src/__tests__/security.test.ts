import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDbForTesting, getDb } from "@/lib/db";
import { auditLogs, servers } from "@/lib/db/schema";
import {
  ReadOnlyServerError,
  applySecurityHeaders,
  assertQueryAllowedForServer,
  assertServerWritable,
  isReadOnlyQuery,
  isSameOriginMutation,
  redactSensitiveQueryText,
  sanitizeDownloadFilename,
  sanitizeErrorMessage,
} from "@/lib/security";
import { SqliteAdapter } from "@/lib/adapters/sqlite";
import { validateS3Bucket, validateS3Endpoint, validateS3Region } from "@/lib/s3";

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => ({ value: "mock-token" }),
  })),
}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireSession: vi.fn(async () => ({ username: "admin", role: "admin" as const })),
  };
});

import { POST as insertRecordPost } from "@/app/api/servers/[id]/data/route";
import { POST as executeQueryPost } from "@/app/api/servers/[id]/query/route";
import { GET as auditGet } from "@/app/api/audit/route";

describe("Security Hardening", () => {
  describe("sanitizeErrorMessage", () => {
    it("scrubs embedded URI credentials, bearer tokens, and secret key-value pairs", () => {
      const msg1 = sanitizeErrorMessage(
        new Error("connect failed for postgresql://owner:SuperSecret123!@pg-host:5432/app")
      );
      expect(msg1).not.toContain("SuperSecret123!");
      expect(msg1).toContain("postgresql://***:***@pg-host:5432/app");

      const msg2 = sanitizeErrorMessage(
        "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig password=my_pass_123"
      );
      expect(msg2).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(msg2).not.toContain("my_pass_123");
      expect(msg2).toContain("[REDACTED]");

      // JSON-formatted secret & empty-user Redis URI
      const msg3 = sanitizeErrorMessage(
        'Failed {"password": "JsonSecret99"} redis://:RedisPass88@cache:6379/0'
      );
      expect(msg3).not.toContain("JsonSecret99");
      expect(msg3).not.toContain("RedisPass88");
    });

    it("redacts passwords in SQL/Redis queries and sanitizes download filenames", () => {
      const redactedPg = redactSensitiveQueryText(
        "ALTER ROLE app_usr WITH PASSWORD 'SuperSecretPassword!1'"
      );
      expect(redactedPg).not.toContain("SuperSecretPassword!1");
      expect(redactedPg).toContain("[REDACTED]");

      const redactedRedis = redactSensitiveQueryText("AUTH default MyRedisSecret99");
      expect(redactedRedis).not.toContain("MyRedisSecret99");

      expect(sanitizeDownloadFilename('../../evil"\r\n.sql')).toBe("evil_.sql");
    });
  });

  describe("Advanced Read-Only & SSRF Defenses (Loop 1)", () => {
    it("blocks SQL tokenizer desyncs, MySQL executable comments, side-effect functions, and write PRAGMAs", () => {
      // Postgres backslash before quote must NOT hide a stacked DROP TABLE
      expect(
        isReadOnlyQuery("postgres", "SELECT '\\'; DROP TABLE users; --'")
      ).toBe(false);
      // Postgres dollar-quoted literal containing DROP is safe inside string
      expect(isReadOnlyQuery("postgres", "SELECT $$DROP TABLE users$$")).toBe(true);
      // MySQL conditional executable comment hiding write statement MUST be blocked
      expect(
        isReadOnlyQuery("mariadb", "SELECT 1 /*!50000 ; DROP TABLE users */")
      ).toBe(false);
      // EXPLAIN ANALYZE & dangerous Postgres functions blocked
      expect(isReadOnlyQuery("postgres", "EXPLAIN ANALYZE SELECT 1")).toBe(false);
      expect(
        isReadOnlyQuery("postgres", "SELECT pg_terminate_backend(1234)")
      ).toBe(false);
      // SQLite write PRAGMA function syntax and mutating zero-arg PRAGMAs blocked, read PRAGMAs allowed
      expect(isReadOnlyQuery("sqlite", "PRAGMA writable_schema(1)")).toBe(false);
      expect(isReadOnlyQuery("sqlite", "PRAGMA optimize")).toBe(false);
      expect(isReadOnlyQuery("sqlite", "PRAGMA wal_checkpoint")).toBe(false);
      expect(isReadOnlyQuery("sqlite", "PRAGMA table_info(users)")).toBe(true);
      expect(isReadOnlyQuery("sqlite", "PRAGMA journal_mode")).toBe(true);
      // Postgres E'...' escape string must NOT hide stacked COMMIT; DROP TABLE
      expect(
        isReadOnlyQuery(
          "postgres",
          "SELECT E'a\\' /* ') AS x; COMMIT; DROP TABLE users; -- */"
        )
      ).toBe(false);
      // Legitimate SQL REPLACE() function in SELECT must remain allowed
      expect(
        isReadOnlyQuery("postgres", "SELECT REPLACE(name, 'a', 'b') FROM users")
      ).toBe(true);
      expect(
        isReadOnlyQuery("mariadb", "REPLACE INTO users VALUES (1, 'x')")
      ).toBe(false);
    });

    it("blocks nested MongoDB write stages/$where and Redis MEMORY PURGE in read-only mode", () => {
      expect(
        isReadOnlyQuery(
          "mongodb",
          JSON.stringify({
            collection: "users",
            operation: "aggregate",
            pipeline: [{ $facet: { a: [{ $out: "pwn" }] } }],
          })
        )
      ).toBe(false);
      expect(
        isReadOnlyQuery(
          "mongodb",
          JSON.stringify({
            collection: "users",
            operation: "find",
            filter: { $where: "sleep(5000)" },
          })
        )
      ).toBe(false);
      expect(isReadOnlyQuery("redis", "MEMORY PURGE")).toBe(false);
      expect(isReadOnlyQuery("redis", "MEMORY USAGE session:1")).toBe(true);
    });

    it("blocks S3 SSRF metadata/loopback endpoints and invalid bucket/region names", () => {
      expect(() => validateS3Endpoint("http://169.254.169.254/latest/meta-data")).toThrow();
      expect(() => validateS3Endpoint("http://127.0.0.1:9000")).toThrow();
      expect(() => validateS3Endpoint("https://user:pass@s3.example.com")).toThrow();
      expect(() => validateS3Bucket("bad/bucket?x=1")).toThrow();
      expect(() => validateS3Region("us-east-1@evil.com")).toThrow();
      expect(validateS3Endpoint("https://acct.r2.cloudflarestorage.com")).toBe(
        "https://acct.r2.cloudflarestorage.com"
      );
    });

    it("blocks SQLite adapter from opening the internal app.db metadata database", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbm-appdb-block-"));
      const origDataDir = process.env.DATA_DIR;
      try {
        process.env.DATA_DIR = tmpDir;
        closeDbForTesting();
        getDb(); // creates app.db in tmpDir

        const adapter = new SqliteAdapter({
          id: "evil-sqlite",
          name: "Evil",
          engine: "sqlite",
          databaseName: path.join(tmpDir, "app.db"),
          sslEnabled: false,
        });
        const res = await adapter.testConnection();
        expect(res.ok).toBe(false);
        expect(res.error).toMatch(/prohibited/i);
        await adapter.close();
      } finally {
        closeDbForTesting();
        process.env.DATA_DIR = origDataDir;
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("isReadOnlyQuery", () => {
    it("allows safe single-statement SQL read queries", () => {
      expect(isReadOnlyQuery("postgres", "SELECT * FROM users LIMIT 10;")).toBe(true);
      expect(isReadOnlyQuery("postgres", "-- comment\nWITH a AS (SELECT 1) SELECT * FROM a")).toBe(true);
      expect(isReadOnlyQuery("sqlite", "EXPLAIN QUERY PLAN SELECT * FROM users")).toBe(true);
      expect(isReadOnlyQuery("sqlite", "PRAGMA table_info(users)")).toBe(true);
      expect(isReadOnlyQuery("mariadb", "SHOW TABLES")).toBe(true);
    });

    it("blocks SQL writes, DDL, PRAGMA writes, and multi-statement injection", () => {
      expect(isReadOnlyQuery("postgres", "DELETE FROM users")).toBe(false);
      expect(isReadOnlyQuery("postgres", "INSERT INTO users VALUES (1)")).toBe(false);
      expect(isReadOnlyQuery("postgres", "UPDATE users SET role='admin'")).toBe(false);
      expect(isReadOnlyQuery("postgres", "DROP TABLE users")).toBe(false);
      expect(isReadOnlyQuery("postgres", "SELECT 1; DROP TABLE users;")).toBe(false);
      expect(isReadOnlyQuery("sqlite", "PRAGMA journal_mode = WAL")).toBe(false);
      expect(
        isReadOnlyQuery(
          "postgres",
          "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d"
        )
      ).toBe(false);
    });

    it("enforces read-only operations for MongoDB and Redis", () => {
      expect(
        isReadOnlyQuery(
          "mongodb",
          JSON.stringify({ collection: "users", operation: "find", filter: {} })
        )
      ).toBe(true);
      expect(
        isReadOnlyQuery(
          "mongodb",
          JSON.stringify({ collection: "users", operation: "deleteMany", filter: {} })
        )
      ).toBe(false);
      expect(
        isReadOnlyQuery(
          "mongodb",
          JSON.stringify({
            collection: "users",
            operation: "aggregate",
            pipeline: [{ $match: {} }, { $out: "hacked" }],
          })
        )
      ).toBe(false);

      expect(isReadOnlyQuery("redis", "GET session:1")).toBe(true);
      expect(isReadOnlyQuery("redis", "HGETALL user:1")).toBe(true);
      expect(isReadOnlyQuery("redis", "SET foo bar")).toBe(false);
      expect(isReadOnlyQuery("redis", "FLUSHALL")).toBe(false);
      expect(isReadOnlyQuery("redis", "GET a\nDEL a")).toBe(false);
    });

    it("throws ReadOnlyServerError on assertServerWritable / assertQueryAllowedForServer", () => {
      expect(() =>
        assertServerWritable({ readOnly: true, name: "Prod PG" })
      ).toThrow(ReadOnlyServerError);
      expect(() =>
        assertQueryAllowedForServer(
          { readOnly: true, engine: "postgres", name: "Prod PG" },
          "DROP TABLE users"
        )
      ).toThrow(ReadOnlyServerError);
      expect(() =>
        assertQueryAllowedForServer(
          { readOnly: true, engine: "postgres", name: "Prod PG" },
          "SELECT 1"
        )
      ).not.toThrow();
    });
  });

  describe("isSameOriginMutation & applySecurityHeaders", () => {
    it("blocks cross-origin mutations and allows same-origin requests", () => {
      expect(
        isSameOriginMutation({
          method: "POST",
          url: "https://db.example.com/api/servers",
          headers: new Headers({
            host: "db.example.com",
            origin: "https://evil.example.org",
          }),
        })
      ).toBe(false);

      expect(
        isSameOriginMutation({
          method: "DELETE",
          url: "https://db.example.com/api/servers/1",
          headers: new Headers({
            host: "db.example.com",
            "sec-fetch-site": "cross-site",
          }),
        })
      ).toBe(false);

      expect(
        isSameOriginMutation({
          method: "POST",
          url: "https://db.example.com/api/servers",
          headers: new Headers({
            host: "db.example.com",
            origin: "https://db.example.com",
          }),
        })
      ).toBe(true);

      expect(
        isSameOriginMutation({
          method: "GET",
          url: "https://db.example.com/api/servers",
          headers: new Headers({
            host: "db.example.com",
            origin: "https://other.example.org",
          }),
        })
      ).toBe(true);
    });

    it("applies standard security headers and no-store on API paths", () => {
      const apiRes = applySecurityHeaders(
        NextResponse.json({ ok: true }),
        "/api/servers"
      );
      expect(apiRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(apiRes.headers.get("X-Frame-Options")).toBe("DENY");
      expect(apiRes.headers.get("Referrer-Policy")).toBe(
        "strict-origin-when-cross-origin"
      );
      expect(apiRes.headers.get("Cache-Control")).toBe("no-store, max-age=0");

      const pageRes = applySecurityHeaders(NextResponse.next(), "/servers");
      expect(pageRes.headers.get("X-Frame-Options")).toBe("DENY");
      expect(pageRes.headers.get("Cache-Control")).toBeNull();
    });
  });

  describe("Read-Only Safe Mode API Enforcement & Audit Trail", () => {
    let tmpDir: string;
    let sampleDbPath: string;
    const origDataDir = process.env.DATA_DIR;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbm-sec-test-"));
      process.env.DATA_DIR = tmpDir;
      closeDbForTesting();

      sampleDbPath = path.join(tmpDir, "sample.sqlite");
      const sdb = new BetterSqlite3(sampleDbPath);
      sdb.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items VALUES (1, 'a');");
      sdb.close();

      const db = getDb();
      const now = Date.now();
      db.insert(servers)
        .values({
          id: "ro-srv-1",
          name: "Prod ReadOnly SQLite",
          engine: "sqlite",
          databaseName: sampleDbPath,
          sslEnabled: false,
          isInternalDokploy: false,
          readOnly: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });

    afterEach(() => {
      closeDbForTesting();
      process.env.DATA_DIR = origDataDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("returns 403 on write mutation and write query, allows SELECT, and records blocked audit events", async () => {
      const insertReq = new NextRequest(
        "http://localhost:3000/api/servers/ro-srv-1/data",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ objectName: "items", data: { name: "bad" } }),
        }
      );
      const insertRes = await insertRecordPost(insertReq, {
        params: Promise.resolve({ id: "ro-srv-1" }),
      });
      expect(insertRes.status).toBe(403);

      const writeQueryReq = new NextRequest(
        "http://localhost:3000/api/servers/ro-srv-1/query",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "DELETE FROM items;" }),
        }
      );
      const writeQueryRes = await executeQueryPost(writeQueryReq, {
        params: Promise.resolve({ id: "ro-srv-1" }),
      });
      expect(writeQueryRes.status).toBe(403);

      const readQueryReq = new NextRequest(
        "http://localhost:3000/api/servers/ro-srv-1/query",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "SELECT * FROM items;" }),
        }
      );
      const readQueryRes = await executeQueryPost(readQueryReq, {
        params: Promise.resolve({ id: "ro-srv-1" }),
      });
      expect(readQueryRes.status).toBe(200);

      const auditReq = new NextRequest(
        "http://localhost:3000/api/audit?status=blocked"
      );
      const auditRes = await auditGet(auditReq);
      expect(auditRes.status).toBe(200);
      const auditBody = (await auditRes.json()) as {
        logs: Array<typeof auditLogs.$inferSelect>;
      };
      expect(auditBody.logs.length).toBeGreaterThanOrEqual(2);
      expect(auditBody.logs.every((l) => l.status === "blocked")).toBe(true);
    });
  });
});
