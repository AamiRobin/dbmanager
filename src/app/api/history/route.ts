import { desc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import { queryHistory } from "@/lib/db/schema";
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
  return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    await requireSession();
    const sp = request.nextUrl.searchParams;
    const serverId = sp.get("serverId")?.trim() || undefined;
    const rawLimit = sp.get("limit");

    let limit = clampRowLimit(undefined);
    if (rawLimit !== null && rawLimit.trim() !== "") {
      const numeric = Number(rawLimit);
      if (!Number.isFinite(numeric)) {
        throw new ValidationError("Query parameter 'limit' must be a number");
      }
      limit = clampRowLimit(numeric);
    }

    const db = getDb();
    const baseQuery = db.select().from(queryHistory);

    const history = serverId
      ? await baseQuery
          .where(eq(queryHistory.serverId, serverId))
          .orderBy(desc(queryHistory.executedAt))
          .limit(limit)
      : await baseQuery
          .orderBy(desc(queryHistory.executedAt))
          .limit(limit);

    return NextResponse.json({ history }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requireSession();
    const sp = request.nextUrl.searchParams;
    const id = sp.get("id")?.trim() || undefined;
    const serverId = sp.get("serverId")?.trim() || undefined;

    const db = getDb();

    if (id) {
      const deleted = await db
        .delete(queryHistory)
        .where(eq(queryHistory.id, id))
        .returning({ id: queryHistory.id });

      if (deleted.length === 0) {
        return NextResponse.json(
          { error: "History entry not found" },
          { status: 404 }
        );
      }

      return NextResponse.json({ ok: true, id }, { status: 200 });
    }

    if (serverId) {
      await db
        .delete(queryHistory)
        .where(eq(queryHistory.serverId, serverId));

      return NextResponse.json({ ok: true, serverId }, { status: 200 });
    }

    return NextResponse.json(
      { error: "Query parameter 'id' or 'serverId' is required" },
      { status: 400 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
