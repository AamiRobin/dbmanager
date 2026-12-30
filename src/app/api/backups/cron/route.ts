import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { runDueBackupSchedules } from "@/lib/scheduler";
import { sanitizeErrorMessage } from "@/lib/security";

function hasValidCronBearerToken(request: NextRequest): boolean {
  const configuredSecret = process.env.CRON_SECRET?.trim();
  if (!configuredSecret || configuredSecret.length < 16) {
    return false;
  }
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return false;
  }
  const presented = authHeader.slice(7).trim();
  if (!presented) return false;

  const hashA = crypto.createHash("sha256").update(presented).digest();
  const hashB = crypto.createHash("sha256").update(configuredSecret).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function POST(request: NextRequest) {
  try {
    if (!hasValidCronBearerToken(request)) {
      await requireSession();
    }

    const summary = await runDueBackupSchedules(new Date());
    return NextResponse.json({ ok: true, ...summary }, { status: 200 });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof AuthConfigError) {
      return NextResponse.json(
        { error: "Server authentication is misconfigured" },
        { status: 500 }
      );
    }
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }
}
