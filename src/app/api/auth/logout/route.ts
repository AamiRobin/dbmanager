import { NextResponse, type NextRequest } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import {
  SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  verifySessionToken,
} from "@/lib/auth";
import { getClientIp } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  let actor = "admin";
  if (token) {
    try {
      const session = await verifySessionToken(token);
      if (session?.username) actor = session.username;
    } catch {
      // Ignore invalid token on logout
    }
  }

  recordAuditLog({
    actor,
    action: "auth.logout",
    status: "success",
    ip: getClientIp(request.headers),
    details: "Session cookie cleared",
  });

  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    ...getSessionCookieOptions(),
    maxAge: 0,
  });
  return response;
}
