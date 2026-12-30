import type { NextResponse } from "next/server";
import type { DbEngine } from "@/lib/db/schema";

export class ReadOnlyServerError extends Error {
  readonly status = 403;
  constructor(
    message = "This server is in Read-Only Safe Mode. Disable Read-Only Mode in Server Connections to perform write operations."
  ) {
    super(message);
    this.name = "ReadOnlyServerError";
  }
}

const URI_CREDENTIAL_REGEX =
  /(\b[a-z][a-z0-9+.-]*:\/\/)([^:@/\s]*):([^@/\s]+)@/gi;
const BEARER_REGEX = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const SECRET_KV_REGEX =
  /\b(password|passwd|pwd|authToken|token|secret|api_key|apiKey|accessKey|secretKey|access_key|secret_key|session_secret|encryption_key)(["']?\s*[=:]\s*["']?)([^\s&;,'"]{3,})/gi;

export function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err);

  const scrubbed = raw
    .replace(URI_CREDENTIAL_REGEX, "$1***:***@")
    .replace(BEARER_REGEX, "$1[REDACTED]")
    .replace(SECRET_KV_REGEX, "$1$2[REDACTED]")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    .trim();

  if (!scrubbed) {
    return "Operation failed";
  }
  return scrubbed.length > 500 ? `${scrubbed.slice(0, 497)}...` : scrubbed;
}

export function redactSensitiveQueryText(rawQuery: string): string {
  return rawQuery
    .replace(
      /(\bWITH\s+(?:ENCRYPTED\s+)?PASSWORD\s+)'(?:''|[^'])*'/gi,
      "$1'[REDACTED]'"
    )
    .replace(
      /(\bIDENTIFIED\s+BY\s+)'(?:''|\\.|[^'\\])*'/gi,
      "$1'[REDACTED]'"
    )
    .replace(
      /(\bSET\s+PASSWORD\b[^=]*=\s*(?:PASSWORD\s*\(\s*)?)'(?:''|\\.|[^'\\])*'/gi,
      "$1'[REDACTED]'"
    )
    .replace(/^(\s*AUTH\s+)(?:\S+\s+)?\S+/gim, "$1[REDACTED]")
    .replace(URI_CREDENTIAL_REGEX, "$1***:***@");
}

export function sanitizeDownloadFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "download";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "download";
}

const SQL_FORBIDDEN_WRITE_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|MERGE|REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?INTO|UPSERT|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|EXEC|EXECUTE|ATTACH|DETACH|VACUUM|REINDEX|LOCK|UNLOCK|RENAME|SET|COMMIT|ROLLBACK|SAVEPOINT|BEGIN|START\s+TRANSACTION|LOAD|IMPORT|INTO\s+OUTFILE|INTO\s+DUMPFILE)\b/i;

const SQL_FORBIDDEN_SIDE_EFFECT_FUNCTIONS =
  /\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|lo_unlink|dblink_exec|setval|load_extension)\s*\(/i;

const SAFE_SQLITE_READ_PRAGMAS = new Set([
  "table_info",
  "table_xinfo",
  "table_list",
  "index_list",
  "index_info",
  "index_xinfo",
  "foreign_key_list",
  "foreign_key_check",
  "database_list",
  "collation_list",
  "pragma_list",
  "function_list",
  "module_list",
  "compile_options",
  "integrity_check",
  "quick_check",
]);

const SAFE_SQLITE_GETTER_PRAGMAS = new Set([
  ...SAFE_SQLITE_READ_PRAGMAS,
  "user_version",
  "schema_version",
  "application_id",
  "data_version",
  "journal_mode",
  "foreign_keys",
  "encoding",
  "page_size",
  "page_count",
  "freelist_count",
  "cache_size",
  "synchronous",
  "busy_timeout",
  "auto_vacuum",
  "temp_store",
  "locking_mode",
  "query_only",
  "read_uncommitted",
  "recursive_triggers",
  "secure_delete",
  "wal_autocheckpoint",
  "mmap_size",
  "max_page_count",
]);

function matchDollarTag(sql: string, index: number): string | null {
  if (sql[index] !== "$") return null;
  let j = index + 1;
  if (j < sql.length && sql[j] === "$") {
    return "$$";
  }
  if (j < sql.length && /[A-Za-z_]/.test(sql[j])) {
    j += 1;
    while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) {
      j += 1;
    }
    if (j < sql.length && sql[j] === "$") {
      return sql.slice(index, j + 1);
    }
  }
  return null;
}

export function stripSqlCommentsAndStrings(
  sql: string,
  engine?: DbEngine
): string {
  const isMySqlFamily = engine === "mysql" || engine === "mariadb";
  const isPostgres = engine === "postgres";
  const isSqlite = engine === "sqlite";

  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment --
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
      continue;
    }
    // Line comment # (MySQL/MariaDB only)
    if (isMySqlFamily && ch === "#") {
      i += 1;
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
      continue;
    }
    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      // MySQL/MariaDB conditional executable comments /*! ... */ execute on the server!
      // Preserve their body so validators inspect any hidden statements.
      if (isMySqlFamily && sql[i + 2] === "!") {
        i += 3;
        while (i < sql.length && /[0-9]/.test(sql[i])) i++;
        out += " ";
        continue;
      }
      i += 2;
      let depth = 1;
      while (i < sql.length && depth > 0) {
        if (isPostgres && sql[i] === "/" && sql[i + 1] === "*") {
          depth += 1;
          i += 2;
          continue;
        }
        if (sql[i] === "*" && sql[i + 1] === "/") {
          depth -= 1;
          i += 2;
          continue;
        }
        i += 1;
      }
      out += " ";
      continue;
    }
    // Closing */ of an unstripped MySQL executable comment
    if (isMySqlFamily && ch === "*" && next === "/") {
      i += 2;
      out += " ";
      continue;
    }
    // PostgreSQL dollar-quoted string $tag$...$tag$
    if (isPostgres && ch === "$") {
      const tag = matchDollarTag(sql, i);
      if (tag) {
        i += tag.length;
        const closeIdx = sql.indexOf(tag, i);
        if (closeIdx === -1) {
          i = sql.length;
        } else {
          i = closeIdx + tag.length;
        }
        out += " '' ";
        continue;
      }
    }
    // PostgreSQL E'...' / e'...' escape string literal (supports \' even when standard_conforming_strings=on)
    if (
      isPostgres &&
      (ch === "E" || ch === "e") &&
      next === "'" &&
      (i === 0 || !/[A-Za-z0-9_$]/.test(sql[i - 1]))
    ) {
      i += 2;
      while (i < sql.length) {
        if (sql[i] === "\\" && i + 1 < sql.length) {
          i += 2;
          continue;
        }
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " '' ";
      continue;
    }
    // Single-quoted string literal
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (isMySqlFamily && sql[i] === "\\" && i + 1 < sql.length) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " '' ";
      continue;
    }
    // Double-quoted identifier
    if (ch === '"') {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (isMySqlFamily && sql[i] === "\\" && i + 1 < sql.length) {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      out += ' "" ';
      continue;
    }
    // Backtick identifier
    if (ch === "`") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "`" && sql[i + 1] === "`") {
          i += 2;
          continue;
        }
        if (sql[i] === "`") {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " `` ";
      continue;
    }
    // SQLite bracket identifier [...]
    if (isSqlite && ch === "[") {
      i += 1;
      while (i < sql.length && sql[i] !== "]") {
        i += 1;
      }
      if (i < sql.length && sql[i] === "]") {
        i += 1;
      }
      out += " [] ";
      continue;
    }

    out += ch;
    i += 1;
  }
  return out.trim();
}

const READ_ONLY_REDIS_COMMANDS = new Set([
  "PING",
  "ECHO",
  "INFO",
  "DBSIZE",
  "TYPE",
  "TTL",
  "PTTL",
  "EXISTS",
  "GET",
  "MGET",
  "STRLEN",
  "GETRANGE",
  "HGET",
  "HMGET",
  "HGETALL",
  "HKEYS",
  "HVALS",
  "HLEN",
  "HEXISTS",
  "LRANGE",
  "LLEN",
  "LINDEX",
  "SMEMBERS",
  "SCARD",
  "SISMEMBER",
  "ZRANGE",
  "ZREVRANGE",
  "ZCARD",
  "ZSCORE",
  "ZRANK",
  "SCAN",
  "HSCAN",
  "SSCAN",
  "ZSCAN",
  "TIME",
]);

const READ_ONLY_MONGO_OPS = new Set([
  "find",
  "findone",
  "count",
  "countdocuments",
  "estimateddocumentcount",
  "distinct",
  "aggregate",
]);

const FORBIDDEN_MONGO_READ_KEYS = new Set([
  "$out",
  "$merge",
  "$where",
  "$function",
  "$accumulator",
]);

function containsForbiddenMongoKey(value: unknown, depth = 0): boolean {
  if (depth > 30) {
    // Fail closed on abnormally deep nesting
    return true;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenMongoKey(item, depth + 1));
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_MONGO_READ_KEYS.has(key.toLowerCase())) {
      return true;
    }
    if (containsForbiddenMongoKey(nested, depth + 1)) {
      return true;
    }
  }
  return false;
}

export function isReadOnlyQuery(engine: DbEngine, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;

  if (engine === "redis") {
    // Reject multi-line command batching in read-only mode
    if (/[\r\n]/.test(trimmed)) return false;
    const tokens = trimmed.split(/\s+/);
    const firstToken = tokens[0]?.toUpperCase() ?? "";
    if (firstToken === "MEMORY") {
      return (tokens[1]?.toUpperCase() ?? "") === "USAGE";
    }
    return READ_ONLY_REDIS_COMMANDS.has(firstToken);
  }

  if (engine === "mongodb") {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return false;
      }
      const op = String(parsed.operation ?? "find").trim().toLowerCase();
      if (!READ_ONLY_MONGO_OPS.has(op)) {
        return false;
      }
      if (
        containsForbiddenMongoKey(parsed.pipeline) ||
        containsForbiddenMongoKey(parsed.filter)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  // SQL engines (postgres, mariadb, mysql, sqlite)
  const cleaned = stripSqlCommentsAndStrings(trimmed, engine);
  if (!cleaned) return false;

  // Strip a single trailing semicolon; reject any remaining semicolons (multi-statement)
  const withoutTrailingSemi = cleaned.replace(/;\s*$/, "").trim();
  if (!withoutTrailingSemi || withoutTrailingSemi.includes(";")) {
    return false;
  }

  if (SQL_FORBIDDEN_WRITE_KEYWORDS.test(withoutTrailingSemi)) {
    return false;
  }

  if (SQL_FORBIDDEN_SIDE_EFFECT_FUNCTIONS.test(withoutTrailingSemi)) {
    return false;
  }

  // Block EXPLAIN ANALYZE (actually executes the inner query/triggers)
  if (/^EXPLAIN\b/i.test(withoutTrailingSemi) && /\bANALYZE\b/i.test(withoutTrailingSemi)) {
    return false;
  }

  // Allow PRAGMA only for safe read-only SQLite pragmas (block '=' and non-read function assignments)
  if (/^PRAGMA\b/i.test(withoutTrailingSemi)) {
    if (engine !== "sqlite") return false;
    if (withoutTrailingSemi.includes("=")) return false;
    const pragmaMatch = withoutTrailingSemi.match(
      /^PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?$/i
    );
    if (!pragmaMatch) return false;
    const pragmaName = pragmaMatch[1].toLowerCase();
    const hasArg = Boolean(pragmaMatch[2]);
    if (hasArg) {
      return SAFE_SQLITE_READ_PRAGMAS.has(pragmaName);
    }
    return SAFE_SQLITE_GETTER_PRAGMAS.has(pragmaName);
  }

  // Allow SELECT, EXPLAIN (without ANALYZE), SHOW, DESCRIBE, DESC, VALUES, TABLE, WITH ... SELECT
  if (/^(SELECT|EXPLAIN|SHOW|DESCRIBE|DESC|VALUES|TABLE)\b/i.test(withoutTrailingSemi)) {
    return true;
  }

  if (/^WITH\b/i.test(withoutTrailingSemi) && /\bSELECT\b/i.test(withoutTrailingSemi)) {
    return true;
  }

  return false;
}

export function assertServerWritable(serverConfig: {
  readOnly?: boolean;
  name?: string;
}): void {
  if (serverConfig.readOnly) {
    throw new ReadOnlyServerError(
      serverConfig.name
        ? `"${serverConfig.name}" is in Read-Only Safe Mode. Write and destructive operations are blocked.`
        : undefined
    );
  }
}

export function assertQueryAllowedForServer(
  serverConfig: { readOnly?: boolean; engine: DbEngine; name?: string },
  query: string
): void {
  if (!serverConfig.readOnly) {
    return;
  }
  if (!isReadOnlyQuery(serverConfig.engine, query)) {
    throw new ReadOnlyServerError(
      `"${serverConfig.name ?? "Server"}" is in Read-Only Safe Mode. Only read-only queries are permitted.`
    );
  }
}

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

function getExpectedHost(request: { headers: Headers; url: string }): string {
  const trustProxy = process.env.TRUST_PROXY !== "false";
  const forwardedHost = trustProxy
    ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    : undefined;
  const hostHeader =
    (forwardedHost && /^[a-zA-Z0-9.:[\]-]+$/.test(forwardedHost)
      ? forwardedHost
      : undefined) || request.headers.get("host")?.trim();
  if (hostHeader) {
    return hostHeader.toLowerCase();
  }
  return new URL(request.url).host.toLowerCase();
}

export function isSameOriginMutation(request: {
  method: string;
  headers: Headers;
  url: string;
}): boolean {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return true;
  }

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site" || secFetchSite === "same-site") {
    return false;
  }

  const originHeader = request.headers.get("origin")?.trim();
  const refererHeader = request.headers.get("referer")?.trim();

  if (!originHeader) {
    if (refererHeader) {
      try {
        const parsedReferer = new URL(refererHeader);
        return parsedReferer.host.toLowerCase() === getExpectedHost(request);
      } catch {
        return false;
      }
    }
    // Allow non-browser / server-to-server requests that omit both Origin and Referer
    return true;
  }

  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === getExpectedHost(request);
  } catch {
    return false;
  }
}

export function applySecurityHeaders(
  response: NextResponse,
  pathname: string
): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  response.headers.set("X-DNS-Prefetch-Control", "off");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );

  if (
    process.env.NODE_ENV === "production" &&
    process.env.COOKIE_SECURE !== "false"
  ) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }

  if (pathname.startsWith("/api/")) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
  }

  return response;
}
