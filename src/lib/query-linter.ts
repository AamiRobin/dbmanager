import type { DbEngine } from "@/lib/db/schema";
import { stripSqlCommentsAndStrings } from "@/lib/security";

export type QueryLintSeverity = "critical" | "warning";

export interface QueryLintFinding {
  code: string;
  severity: QueryLintSeverity;
  title: string;
  message: string;
}

export function lintQuery(engine: DbEngine, rawQuery: string): QueryLintFinding[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const findings: QueryLintFinding[] = [];

  if (engine === "redis") {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const firstCmd = line.toUpperCase().split(/\s+/)[0] ?? "";
      if (firstCmd === "FLUSHALL" || firstCmd === "FLUSHDB") {
        findings.push({
          code: "REDIS_FLUSH",
          severity: "critical",
          title: `Destructive Redis command (${firstCmd})`,
          message: `${firstCmd} permanently wipes all keys from ${
            firstCmd === "FLUSHALL" ? "every Redis database" : "the current Redis database"
          }.`,
        });
      } else if (
        firstCmd === "SHUTDOWN" ||
        firstCmd === "DEBUG" ||
        firstCmd === "CONFIG" ||
        firstCmd === "ACL" ||
        firstCmd === "MODULE"
      ) {
        findings.push({
          code: "REDIS_ADMIN",
          severity: "critical",
          title: `Dangerous server command (${firstCmd})`,
          message: `${firstCmd} can terminate, reconfigure, or stall the Redis instance.`,
        });
      } else if (firstCmd === "KEYS") {
        findings.push({
          code: "REDIS_KEYS",
          severity: "warning",
          title: "Avoid KEYS in production",
          message:
            "KEYS blocks the single-threaded Redis event loop. Prefer SCAN for prefix matching.",
        });
      }
    }
    const seenRedis = new Set<string>();
    return findings.filter((f) => {
      if (seenRedis.has(f.code)) return false;
      seenRedis.add(f.code);
      return true;
    });
  }

  if (engine === "mongodb") {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const op = String(parsed.operation ?? "find").toLowerCase();
        if (op === "drop" || op === "dropcollection" || op === "dropdatabase") {
          findings.push({
            code: "MONGO_DROP",
            severity: "critical",
            title: `Destructive MongoDB operation (${op})`,
            message: "Dropping a collection or database permanently removes all its documents.",
          });
        }
        if (op === "deletemany" || op === "updatemany") {
          const filter = parsed.filter;
          const isEmptyFilter =
            !filter ||
            (typeof filter === "object" &&
              !Array.isArray(filter) &&
              Object.keys(filter as Record<string, unknown>).length === 0);
          if (isEmptyFilter) {
            findings.push({
              code: "MONGO_UNFILTERED_BULK",
              severity: "critical",
              title: `${op} with empty filter {}`,
              message: `This ${op} targets every document in the collection.`,
            });
          }
        }
      }
    } catch {
      // Syntax error will be reported by execution
    }
    return findings;
  }

  // SQL engines (postgres, mariadb, mysql, sqlite)
  const cleaned = stripSqlCommentsAndStrings(trimmed, engine);
  const statements = cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of statements) {
    if (/\bDROP\s+(DATABASE|SCHEMA|TABLE)\b/i.test(stmt)) {
      findings.push({
        code: "SQL_DROP",
        severity: "critical",
        title: "Destructive DROP statement",
        message:
          "DROP permanently deletes the target table, schema, or database and cannot be undone.",
      });
    }

    if (/\bTRUNCATE\b/i.test(stmt)) {
      findings.push({
        code: "SQL_TRUNCATE",
        severity: "critical",
        title: "Destructive TRUNCATE statement",
        message: "TRUNCATE immediately removes every row from the target table.",
      });
    }

    if (/\bDELETE\s+FROM\b/i.test(stmt) && !/\bWHERE\b/i.test(stmt)) {
      findings.push({
        code: "SQL_DELETE_NO_WHERE",
        severity: "critical",
        title: "DELETE without WHERE clause",
        message:
          "This DELETE statement has no WHERE clause and will delete every row in the table.",
      });
    }

    if (
      /\bUPDATE\b/i.test(stmt) &&
      /\bSET\b/i.test(stmt) &&
      !/\bWHERE\b/i.test(stmt)
    ) {
      findings.push({
        code: "SQL_UPDATE_NO_WHERE",
        severity: "critical",
        title: "UPDATE without WHERE clause",
        message:
          "This UPDATE statement has no WHERE clause and will overwrite every row in the table.",
      });
    }

    if (/\bALTER\s+TABLE\b[\s\S]*\bDROP\s+COLUMN\b/i.test(stmt)) {
      findings.push({
        code: "SQL_DROP_COLUMN",
        severity: "warning",
        title: "ALTER TABLE drops a column",
        message:
          "Dropping a column permanently discards its stored data and may break running apps.",
      });
    }
  }

  // Deduplicate by code
  const seen = new Set<string>();
  return findings.filter((f) => {
    if (seen.has(f.code)) return false;
    seen.add(f.code);
    return true;
  });
}

export function hasCriticalLintFindings(findings: QueryLintFinding[]): boolean {
  return findings.some((f) => f.severity === "critical");
}
