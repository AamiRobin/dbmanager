import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthConfigError,
  SESSION_COOKIE_NAME,
  UnauthorizedError,
  requireSession,
  sanitizeRedirectTarget,
  signSession,
  verifyCredentials,
  verifyPasswordHash,
  verifySessionToken,
} from "@/lib/auth";
import { resetRateLimiterForTesting } from "@/lib/rate-limit";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { proxy } from "@/proxy";

const mockCookieStore = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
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

const TEST_SESSION_SECRET =
  "test-session-secret-0123456789abcdef0123456789abcdef";
const TEST_ADMIN_USER = "admin";
const TEST_ADMIN_PASS = "CorrectHorseBatteryStaple!99";

function makeScryptHash(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

describe("Authentication, Session Guards, Rate Limiting & Proxy", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    process.env.ADMIN_USERNAME = TEST_ADMIN_USER;
    process.env.ADMIN_PASSWORD_HASH = makeScryptHash(TEST_ADMIN_PASS);
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.COOKIE_SECURE;
    resetRateLimiterForTesting();
    mockCookieStore.clear();
  });

  afterEach(() => {
    process.env = { ...envBackup };
    resetRateLimiterForTesting();
    mockCookieStore.clear();
  });

  describe("Password Hash Verification (bcrypt & scrypt)", () => {
    it("verifies bcrypt ($2b$) hashes", async () => {
      const hash = bcrypt.hashSync(TEST_ADMIN_PASS, 4);
      expect(await verifyPasswordHash(TEST_ADMIN_PASS, hash)).toBe(true);
      expect(await verifyPasswordHash("wrong-password", hash)).toBe(false);
    });

    it("verifies Node scrypt (scrypt:<salt>:<hash>) hashes", async () => {
      const hash = makeScryptHash(TEST_ADMIN_PASS);
      expect(await verifyPasswordHash(TEST_ADMIN_PASS, hash)).toBe(true);
      expect(await verifyPasswordHash("wrong-password", hash)).toBe(false);
    });

    it("rejects malformed or unsupported password hashes", async () => {
      expect(await verifyPasswordHash("pass", "plaintext-pass")).toBe(false);
      expect(await verifyPasswordHash("pass", "scrypt:onlytwo")).toBe(false);
      expect(await verifyPasswordHash("pass", "scrypt:salt:shorthex")).toBe(
        false
      );
      expect(await verifyPasswordHash("", "scrypt:salt:shorthex")).toBe(false);
    });

    it("verifyCredentials checks both username and password against env vars", async () => {
      expect(await verifyCredentials(TEST_ADMIN_USER, TEST_ADMIN_PASS)).toBe(
        true
      );
      expect(await verifyCredentials("otheruser", TEST_ADMIN_PASS)).toBe(false);
      expect(await verifyCredentials(TEST_ADMIN_USER, "wrong")).toBe(false);
    });

    it("throws AuthConfigError if required auth env vars are missing", async () => {
      delete process.env.ADMIN_PASSWORD_HASH;
      await expect(
        verifyCredentials(TEST_ADMIN_USER, TEST_ADMIN_PASS)
      ).rejects.toThrow(AuthConfigError);
    });
  });

  describe("JWT Signing & Verification (jose HS256)", () => {
    it("signs and verifies a valid HS256 session token", async () => {
      const token = await signSession(TEST_ADMIN_USER);
      const session = await verifySessionToken(token);
      expect(session).toEqual({ username: TEST_ADMIN_USER, role: "admin" });
    });

    it("rejects tampered tokens", async () => {
      const token = await signSession(TEST_ADMIN_USER);
      const parts = token.split(".");
      const tamperedSig =
        parts[2].slice(0, -2) + (parts[2].endsWith("AA") ? "BB" : "AA");
      const tampered = `${parts[0]}.${parts[1]}.${tamperedSig}`;

      expect(await verifySessionToken(tampered)).toBeNull();
    });

    it("rejects tokens signed with a different secret", async () => {
      const foreignToken = await new SignJWT({
        sub: TEST_ADMIN_USER,
        role: "admin",
      })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(new TextEncoder().encode("wrong-secret-key-wrong-secret-key"));

      expect(await verifySessionToken(foreignToken)).toBeNull();
    });

    it("rejects expired tokens", async () => {
      const expiredToken = await new SignJWT({
        sub: TEST_ADMIN_USER,
        role: "admin",
      })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(new TextEncoder().encode(TEST_SESSION_SECRET));

      expect(await verifySessionToken(expiredToken)).toBeNull();
    });

    it("rejects empty or invalid-role tokens", async () => {
      expect(await verifySessionToken("")).toBeNull();
      const nonAdmin = await new SignJWT({ sub: "guest", role: "viewer" })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(new TextEncoder().encode(TEST_SESSION_SECRET));

      expect(await verifySessionToken(nonAdmin)).toBeNull();
    });

    it("requireSession throws UnauthorizedError when cookie is missing or invalid", async () => {
      await expect(requireSession()).rejects.toThrow(UnauthorizedError);

      mockCookieStore.set(SESSION_COOKIE_NAME, "not.a.valid.jwt");
      await expect(requireSession()).rejects.toThrow(UnauthorizedError);

      const validToken = await signSession(TEST_ADMIN_USER);
      mockCookieStore.set(SESSION_COOKIE_NAME, validToken);
      await expect(requireSession()).resolves.toEqual({
        username: TEST_ADMIN_USER,
        role: "admin",
      });
    });
  });

  describe("POST /api/auth/login & Rate Limiter", () => {
    function buildLoginRequest(body: unknown, ip = "203.0.113.10"): NextRequest {
      return new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify(body),
      });
    }

    it("returns 200 and sets HttpOnly, SameSite=Lax cookie on valid credentials", async () => {
      const req = buildLoginRequest({
        username: TEST_ADMIN_USER,
        password: TEST_ADMIN_PASS,
      });
      const res = await loginPost(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json).toEqual({ ok: true, username: TEST_ADMIN_USER });

      const setCookie = res.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookie.toLowerCase()).toContain("httponly");
      expect(setCookie.toLowerCase()).toContain("samesite=lax");
      expect(setCookie).toContain("Path=/");

      const cookieValue = res.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";
      expect(await verifySessionToken(cookieValue)).toEqual({
        username: TEST_ADMIN_USER,
        role: "admin",
      });
    });

    it("returns 401 on invalid credentials and 429 with Retry-After after 5 failures", async () => {
      const ip = "198.51.100.42";
      for (let i = 0; i < 5; i++) {
        const res = await loginPost(
          buildLoginRequest(
            { username: TEST_ADMIN_USER, password: "bad-password" },
            ip
          )
        );
        expect(res.status).toBe(401);
      }

      const blockedRes = await loginPost(
        buildLoginRequest(
          { username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS },
          ip
        )
      );
      expect(blockedRes.status).toBe(429);
      const retryAfter = Number(blockedRes.headers.get("retry-after"));
      expect(retryAfter).toBeGreaterThan(0);

      const body = await blockedRes.json();
      expect(body.retryAfterSeconds).toBeGreaterThan(0);
    });

    it("resets the failure counter on successful login before reaching the limit", async () => {
      const ip = "198.51.100.77";
      for (let i = 0; i < 4; i++) {
        const failRes = await loginPost(
          buildLoginRequest(
            { username: TEST_ADMIN_USER, password: "bad-password" },
            ip
          )
        );
        expect(failRes.status).toBe(401);
      }

      // 5th attempt succeeds -> resets counter
      const okRes = await loginPost(
        buildLoginRequest(
          { username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS },
          ip
        )
      );
      expect(okRes.status).toBe(200);

      // Should allow up to 5 more failed attempts before blocking again
      for (let i = 0; i < 5; i++) {
        const failRes = await loginPost(
          buildLoginRequest(
            { username: TEST_ADMIN_USER, password: "bad-password" },
            ip
          )
        );
        expect(failRes.status).toBe(401);
      }
      const blockedRes = await loginPost(
        buildLoginRequest(
          { username: TEST_ADMIN_USER, password: "bad-password" },
          ip
        )
      );
      expect(blockedRes.status).toBe(429);
    });
  });

  describe("GET /api/auth/me", () => {
    it("returns 401 when unauthenticated", async () => {
      const res = await meGet();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorized" });
    });

    it("returns 200 with username when authenticated", async () => {
      const token = await signSession(TEST_ADMIN_USER);
      mockCookieStore.set(SESSION_COOKIE_NAME, token);

      const res = await meGet();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        authenticated: true,
        username: TEST_ADMIN_USER,
      });
    });
  });

  describe("src/proxy.ts & Open-Redirect Protection", () => {
    it("allows public paths (/api/health, /api/auth/login, /login) without a session", async () => {
      for (const path of ["/api/health", "/api/auth/login", "/login"]) {
        const req = new NextRequest(`http://localhost:3000${path}`);
        const res = await proxy(req);
        expect(res.status).toBe(200);
        expect(res.headers.get("location")).toBeNull();
      }
    });

    it("returns 401 JSON on unauthenticated /api/* requests", async () => {
      const req = new NextRequest("http://localhost:3000/api/servers");
      const res = await proxy(req);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorized" });
    });

    it("rejects tampered cookie on /api/* requests with 401", async () => {
      const req = new NextRequest("http://localhost:3000/api/servers", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=invalid.token.value`,
        },
      });
      const res = await proxy(req);
      expect(res.status).toBe(401);
    });

    it("redirects unauthenticated page requests to /login?from=... preserving internal path", async () => {
      const req = new NextRequest(
        "http://localhost:3000/servers/srv-1?tab=query"
      );
      const res = await proxy(req);
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("from")).toBe("/servers/srv-1?tab=query");
    });

    it("allows authenticated requests through proxy and redirects authenticated /login to safe target", async () => {
      const token = await signSession(TEST_ADMIN_USER);

      const apiReq = new NextRequest("http://localhost:3000/api/servers", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      });
      const apiRes = await proxy(apiReq);
      expect(apiRes.status).toBe(200);

      const loginReq = new NextRequest(
        "http://localhost:3000/login?from=https://evil.example/phish",
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        }
      );
      const loginRes = await proxy(loginReq);
      expect(loginRes.status).toBe(307);
      expect(new URL(loginRes.headers.get("location")!).pathname).toBe("/");
    });

    it.each([
      ["/servers", "/servers"],
      ["/servers/abc?tab=data", "/servers/abc?tab=data"],
      ["https://evil.example", "/"],
      ["http://evil.example", "/"],
      ["//evil.example", "/"],
      ["/\\evil.example", "/"],
      ["javascript:alert(1)", "/"],
      ["", "/"],
      [null, "/"],
    ])("sanitizeRedirectTarget(%s) -> %s", (raw, expected) => {
      expect(sanitizeRedirectTarget(raw)).toBe(expected);
    });
  });
});
