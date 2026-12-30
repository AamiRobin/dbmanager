import { NextResponse, type NextRequest } from "next/server";
import {
  ServerNotFoundError,
  getAdapter,
  getServerConfigForAdapter,
  type ForeignKeySchema,
  type ObjectSchema,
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

const MAX_GRAPH_TABLES = 60;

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
    const database =
      request.nextUrl.searchParams.get("database")?.trim() || undefined;

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      if (!adapter.capabilities.supportsStructure) {
        return NextResponse.json(
          {
            error: `Schema graph is not supported for engine "${adapter.engine}"`,
          },
          { status: 400 }
        );
      }

      const objects = await adapter.listObjects(database, {
        count: MAX_GRAPH_TABLES,
      });
      const tableObjects = objects.filter((o) => o.type === "table");

      const [schemas, foreignKeys] = await Promise.all([
        Promise.all(
          tableObjects.map(async (obj): Promise<ObjectSchema | null> => {
            try {
              return await adapter.getObjectSchema(
                obj.name,
                database,
                obj.schema
              );
            } catch {
              return null;
            }
          })
        ),
        adapter.listForeignKeys
          ? adapter.listForeignKeys(database).catch((): ForeignKeySchema[] => [])
          : Promise.resolve<ForeignKeySchema[]>([]),
      ]);

      return NextResponse.json(
        {
          tables: schemas.filter((s): s is ObjectSchema => s !== null),
          foreignKeys,
          truncated: objects.length >= MAX_GRAPH_TABLES,
        },
        { status: 200 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
