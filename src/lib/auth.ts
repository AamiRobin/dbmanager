import crypto from "node:crypto";
import { promisify } from "node:util";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

const scryptAsync = promisify(crypto.scrypt);
const SESSION_ISSUER = "dbmanager";
const SESSION_AUDIENCE = "dbmanager-admin";

export const SESSION_COOKIE_NAME = "dbm_session";
export const SESSION_TTL_SECONDS = 86_400;

export interface SessionPayload {
  username: string;
  role: "admin";
}

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class AuthConfigError extends Error {
  readonly status = 500;
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

function getAdminUsername(): string {
  const val = process.env.ADMIN_USERNAME?.trim() ?? "";
  if (!val) {
    throw new AuthConfigError("ADMIN_USERNAME environment variable is not set");
  }
  return val;
}

function getAdminPasswordHash(): string {
  const val = process.env.ADMIN_PASSWORD_HASH?.trim() ?? "";
  if (!val) {
    throw new AuthConfigError(
      "ADMIN_PASSWORD_HASH environment variable is not set"
    );
  }
  return val;
}

function getSessionSecretBytes(): Uint8Array {
  const secret = process.env.SESSION_SECRET ?? "";
  if (!secret || secret.trim().length < 32) {
    throw new AuthConfigError(
      "SESSION_SECRET environment variable must be at least 32 characters"
    );
  }
  return new TextEncoder().encode(secret);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function verifyPasswordHash(
  password: string,
  storedHash: string
): Promise<boolean> {
  if (!password || !storedHash) {
    return false;
  }

  if (
    storedHash.startsWith("$2a$") ||
    storedHash.startsWith("$2b$") ||
    storedHash.startsWith("$2y$")
  ) {
    return bcrypt.compare(password, storedHash);
  }

  if (storedHash.startsWith("scrypt:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3) {
      return false;
    }
    const [, saltHex, hashHex] = parts;
    if (!saltHex || !/^[0-9a-fA-F]{128}$/.test(hashHex)) {
      return false;
    }
    const expectedBuffer = Buffer.from(hashHex, "hex");
    const derived = (await scryptAsync(password, saltHex, 64)) as Buffer;
    if (derived.length !== expectedBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expectedBuffer);
  }

  return false;
}

export async function verifyCredentials(
  username: string,
  password: string
): Promise<boolean> {
  const expectedUsername = getAdminUsername();
  const expectedHash = getAdminPasswordHash();

  const [passwordMatches] = await Promise.all([
    verifyPasswordHash(password, expectedHash),
  ]);
  const usernameMatches = timingSafeStringEqual(username, expectedUsername);
  return usernameMatches && passwordMatches;
}

export async function signSession(username: string): Promise<string> {
  const secret = getSessionSecretBytes();
  return new SignJWT({ sub: username, role: "admin" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(secret);
}

export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const secret = getSessionSecretBytes();
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
    });
    if (
      typeof payload.sub === "string" &&
      payload.sub.length > 0 &&
      payload.role === "admin"
    ) {
      return { username: payload.sub, role: "admin" };
    }
    return null;
  } catch (err) {
    if (err instanceof AuthConfigError) {
      throw err;
    }
    return null;
  }
}

export function getCookieSecureFlag(): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return process.env.NODE_ENV === "production";
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    secure: getCookieSecureFlag(),
  };
}

export async function requireSession(): Promise<SessionPayload> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    throw new UnauthorizedError();
  }

  const session = await verifySessionToken(token);
  if (!session) {
    throw new UnauthorizedError();
  }

  return session;
}

export function sanitizeRedirectTarget(
  rawFrom: string | null | undefined
): string {
  if (!rawFrom || typeof rawFrom !== "string") {
    return "/";
  }
  const trimmed = rawFrom.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return "/";
  }
  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (
      parsed.origin !== "http://localhost" ||
      !parsed.pathname.startsWith("/") ||
      parsed.pathname.startsWith("//")
    ) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}
