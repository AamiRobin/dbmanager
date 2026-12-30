import { NextResponse, type NextRequest } from "next/server";
import {
  ServerNotFoundError,
  getAdapter,
  getServerConfigForAdapter,
} from "@/lib/adapters";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError, clampRowLimit } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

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
  if (err instanceof ServerNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  return NextResponse.json(
    { error: sanitizeErrorMessage(err) },
    { status: 500 }
  );
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;

    const sp = request.nextUrl.searchParams;
    const database = sp.get("database") ?? undefined;
    const search = sp.get("search") ?? undefined;
    const cursor = sp.get("cursor") ?? undefined;
    const rawCount = sp.get("count");

    let count: number | undefined;
    if (rawCount !== null && rawCount !== "") {
      const numeric = Number(rawCount);
      if (!Number.isFinite(numeric)) {
        throw new ValidationError("Query parameter 'count' must be a number");
      }
      count = clampRowLimit(numeric);
    }

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      const objects = await adapter.listObjects(database, {
        search,
        cursor,
        count,
      });
      return NextResponse.json({ objects }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
