import { describe, expect, it } from "vitest";
import {
  DDL_IDENTIFIER_REGEX,
  DEFAULT_QUERY_TIMEOUT_MS,
  DEFAULT_ROW_LIMIT,
  MAX_QUERY_TIMEOUT_MS,
  MAX_ROW_LIMIT,
  MIN_QUERY_TIMEOUT_MS,
  RESERVED_DB_NAMES,
  ValidationError,
  clampRowLimit,
  clampTimeoutMs,
  quoteIdentifier,
  validateDdlIdentifier,
} from "@/lib/validators";

describe("DDL Validation, Identifier Quoting & Limit Clamping (src/lib/validators.ts)", () => {
  describe("DDL_IDENTIFIER_REGEX & validateDdlIdentifier", () => {
    it.each([
      "app_db",
      "project1",
      "my_app_production_2026",
      "ab",
      "a" + "b".repeat(40), // 41 chars max
    ])("accepts valid DDL identifier %s", (ident) => {
      expect(DDL_IDENTIFIER_REGEX.test(ident)).toBe(true);
      expect(validateDdlIdentifier(ident, "database")).toBe(ident);
      expect(validateDdlIdentifier(ident, "user")).toBe(ident);
    });

    it.each([
      "",
      "a", // too short (<2 chars)
      "1abc", // starts with digit
      "_abc", // starts with underscore
      "MyDatabase", // uppercase
      "my-database", // hyphen
      "my database", // space
      "db; DROP TABLE users;--", // SQL injection
      'db"name', // quotes
      "a" + "b".repeat(41), // 42 chars (>41)
    ])("rejects invalid DDL identifier %j", (ident) => {
      expect(DDL_IDENTIFIER_REGEX.test(ident)).toBe(false);
      expect(() => validateDdlIdentifier(ident, "database")).toThrow(
        ValidationError
      );
    });

    it.each(Array.from(RESERVED_DB_NAMES))(
      "rejects reserved database name %s when kind='database'",
      (reserved) => {
        expect(() => validateDdlIdentifier(reserved, "database")).toThrow(
          ValidationError
        );
      }
    );

    it("allows non-database identifier check for names only reserved as DBs if regex matches", () => {
      expect(validateDdlIdentifier("admin", "identifier")).toBe("admin");
    });
  });

  describe("quoteIdentifier", () => {
    it("quotes postgres and sqlite identifiers with double quotes and escapes inner double quotes", () => {
      expect(quoteIdentifier("postgres", "users")).toBe('"users"');
      expect(quoteIdentifier("postgres", 'my"table')).toBe('"my""table"');
      expect(quoteIdentifier("sqlite", "user_events")).toBe('"user_events"');
      expect(quoteIdentifier("sqlite", 'bad"col"name')).toBe(
        '"bad""col""name"'
      );
    });

    it("quotes mariadb and mysql identifiers with backticks and escapes inner backticks", () => {
      expect(quoteIdentifier("mariadb", "orders")).toBe("`orders`");
      expect(quoteIdentifier("mariadb", "odd`table")).toBe("`odd``table`");
      expect(quoteIdentifier("mysql", "items")).toBe("`items`");
      expect(quoteIdentifier("mysql", "a`b`c")).toBe("`a``b``c`");
    });

    it("returns identifier unquoted for mongodb and redis", () => {
      expect(quoteIdentifier("mongodb", "events_collection")).toBe(
        "events_collection"
      );
      expect(quoteIdentifier("redis", "session:123")).toBe("session:123");
    });

    it.each(["", "bad\0name", "line\nbreak", "ctrl\x1fchar"])(
      "rejects empty or control-character identifier %j",
      (bad) => {
        expect(() => quoteIdentifier("postgres", bad)).toThrow(ValidationError);
        expect(() => quoteIdentifier("mariadb", bad)).toThrow(ValidationError);
      }
    );
  });

  describe("clampRowLimit", () => {
    it("defaults to 100 when omitted, null, or non-finite", () => {
      expect(DEFAULT_ROW_LIMIT).toBe(100);
      expect(MAX_ROW_LIMIT).toBe(1000);
      expect(clampRowLimit()).toBe(100);
      expect(clampRowLimit(undefined)).toBe(100);
      expect(clampRowLimit(null)).toBe(100);
      expect(clampRowLimit(Number.NaN)).toBe(100);
      expect(clampRowLimit(Number.POSITIVE_INFINITY)).toBe(100);
    });

    it("clamps between 1 and 1000 and truncates decimals", () => {
      expect(clampRowLimit(0)).toBe(1);
      expect(clampRowLimit(-50)).toBe(1);
      expect(clampRowLimit(1)).toBe(1);
      expect(clampRowLimit(42.9)).toBe(42);
      expect(clampRowLimit(1000)).toBe(1000);
      expect(clampRowLimit(5000)).toBe(1000);
    });
  });

  describe("clampTimeoutMs", () => {
    it("defaults to 15000ms when omitted, null, or non-finite", () => {
      expect(DEFAULT_QUERY_TIMEOUT_MS).toBe(15_000);
      expect(clampTimeoutMs()).toBe(15_000);
      expect(clampTimeoutMs(undefined)).toBe(15_000);
      expect(clampTimeoutMs(null)).toBe(15_000);
      expect(clampTimeoutMs(Number.NaN)).toBe(15_000);
    });

    it("clamps between MIN_QUERY_TIMEOUT_MS (1000) and MAX_QUERY_TIMEOUT_MS (60000)", () => {
      expect(clampTimeoutMs(100)).toBe(MIN_QUERY_TIMEOUT_MS);
      expect(clampTimeoutMs(0)).toBe(MIN_QUERY_TIMEOUT_MS);
      expect(clampTimeoutMs(5_500)).toBe(5_500);
      expect(clampTimeoutMs(120_000)).toBe(MAX_QUERY_TIMEOUT_MS);
    });
  });
});
