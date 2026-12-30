import { and, desc, eq, type SQL } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, clampRowLimit } from "@/lib/validators";

function handleRouteError(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof AuthConfigError) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  if (err instanceof ValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  return NextResponse.json(
    { error: sanitizeErrorMessage(err) },
    { status: 500 }
  );
}

const VALID_STATUSES = new Set(["success", "failure", "blocked"]);

export async function GET(request: NextRequest) {
  try {
    await requireSession();
    const sp = request.nextUrl.searchParams;
    const status = sp.get("status")?.trim() || undefined;
    const action = sp.get("action")?.trim() || undefined;
    const rawLimit = sp.get("limit");

    let limit = clampRowLimit(100);
    if (rawLimit !== null && rawLimit.trim() !== "") {
      const numeric = Number(rawLimit);
      if (!Number.isFinite(numeric)) {
        throw new ValidationError("Query parameter 'limit' must be a number");
      }
      limit = clampRowLimit(numeric);
    }

    const conditions: SQL[] = [];
    if (status) {
      if (!VALID_STATUSES.has(status)) {
        throw new ValidationError(`Invalid status filter: "${status}"`);
      }
      conditions.push(
        eq(auditLogs.status, status as "success" | "failure" | "blocked")
      );
    }
    if (action) {
      conditions.push(eq(auditLogs.action, action));
    }

    const db = getDb();
    const logs =
      conditions.length > 0
        ? await db
            .select()
            .from(auditLogs)
            .where(and(...conditions))
            .orderBy(desc(auditLogs.createdAt))
            .limit(limit)
        : await db
            .select()
            .from(auditLogs)
            .orderBy(desc(auditLogs.createdAt))
            .limit(limit);

    return NextResponse.json({ logs }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
