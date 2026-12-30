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
import { ValidationError } from "@/lib/validators";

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
    const schema = sp.get("schema") ?? undefined;
    const objectName = (sp.get("object") ?? sp.get("objectName") ?? "").trim();

    if (!objectName) {
      throw new ValidationError("Query parameter 'object' is required");
    }

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      if (!adapter.capabilities.supportsStructure) {
        return NextResponse.json(
          {
            error: `Structure inspection is not supported for engine "${adapter.engine}"`,
          },
          { status: 400 }
        );
      }

      const objectSchema = await adapter.getObjectSchema(
        objectName,
        database,
        schema
      );
      return NextResponse.json({ schema: objectSchema }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
