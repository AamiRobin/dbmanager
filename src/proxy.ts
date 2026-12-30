import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectTarget,
  verifySessionToken,
} from "@/lib/auth";
import { applySecurityHeaders, isSameOriginMutation } from "@/lib/security";

const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/backups/cron",
  "/login",
]);

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Defense-in-depth CSRF check for mutating API requests
  if (pathname.startsWith("/api/") && !isSameOriginMutation(request)) {
    return applySecurityHeaders(
      NextResponse.json(
        { error: "Cross-origin state-changing request rejected" },
        { status: 403 }
      ),
      pathname
    );
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;

  let session = null;
  if (token) {
    try {
      session = await verifySessionToken(token);
    } catch {
      session = null;
    }
  }

  if (pathname === "/login") {
    if (session) {
      const target = sanitizeRedirectTarget(
        request.nextUrl.searchParams.get("from")
      );
      return applySecurityHeaders(
        NextResponse.redirect(new URL(target, request.url)),
        pathname
      );
    }
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  if (PUBLIC_PATHS.has(pathname)) {
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
        pathname
      );
    }
    const loginUrl = new URL("/login", request.url);
    const fromTarget = sanitizeRedirectTarget(`${pathname}${search}`);
    if (fromTarget !== "/") {
      loginUrl.searchParams.set("from", fromTarget);
    }
    return applySecurityHeaders(NextResponse.redirect(loginUrl), pathname);
  }

  return applySecurityHeaders(NextResponse.next(), pathname);
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|api/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
