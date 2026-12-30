import { NextResponse, type NextRequest } from "next/server";
import {
  AuthConfigError,
  SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  signSession,
  verifyCredentials,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import {
  checkLoginRateLimit,
  getClientIp,
  recordLoginFailure,
  resetLoginRateLimit,
} from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validators";

export async function POST(request: NextRequest) {
  const ip = getClientIp(request.headers);
  const rateStatus = checkLoginRateLimit(ip);

  if (!rateStatus.allowed) {
    recordAuditLog({
      actor: "anonymous",
      action: "auth.login",
      status: "blocked",
      ip,
      details: `Rate limited for ${rateStatus.retryAfterSeconds}s`,
    });
    return NextResponse.json(
      {
        error: "Too many login attempts. Try again later.",
        retryAfterSeconds: rateStatus.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateStatus.retryAfterSeconds),
        },
      }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid login payload",
      },
      { status: 400 }
    );
  }

  try {
    const { username, password } = parsed.data;
    const userBucket = `user:${username.trim().toLowerCase()}`;
    const userRateStatus = checkLoginRateLimit(userBucket, 10);
    if (!userRateStatus.allowed) {
      recordAuditLog({
        actor: username,
        action: "auth.login",
        status: "blocked",
        ip,
        details: `Account rate limited for ${userRateStatus.retryAfterSeconds}s`,
      });
      return NextResponse.json(
        {
          error: "Too many login attempts. Try again later.",
          retryAfterSeconds: userRateStatus.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(userRateStatus.retryAfterSeconds),
          },
        }
      );
    }

    const valid = await verifyCredentials(username, password);

    if (!valid) {
      recordLoginFailure(ip);
      recordLoginFailure(userBucket, 10);
      recordAuditLog({
        actor: username,
        action: "auth.login",
        status: "failure",
        ip,
        details: "Invalid credentials",
      });
      return NextResponse.json(
        { error: "Invalid username or password" },
        { status: 401 }
      );
    }

    resetLoginRateLimit(ip);
    resetLoginRateLimit(userBucket);
    recordAuditLog({
      actor: username,
      action: "auth.login",
      status: "success",
      ip,
      details: "Signed session issued",
    });
    const token = await signSession(username);
    const response = NextResponse.json({ ok: true, username }, { status: 200 });
    response.cookies.set(
      SESSION_COOKIE_NAME,
      token,
      getSessionCookieOptions()
    );
    return response;
  } catch (err) {
    if (err instanceof AuthConfigError) {
      console.error("[auth] Configuration error:", err.message);
      return NextResponse.json(
        { error: "Server authentication is misconfigured" },
        { status: 500 }
      );
    }
    return NextResponse.json(
      { error: "Authentication failed" },
      { status: 500 }
    );
  }
}
