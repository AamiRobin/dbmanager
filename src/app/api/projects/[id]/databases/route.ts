import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ServerNotFoundError,
  getAdapter,
  getServerConfigForAdapter,
} from "@/lib/adapters";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import {
  projectDatabases,
  projects,
  toPublicProjectDatabase,
} from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { buildConnectionSnippets } from "@/lib/snippets";
import {
  DDL_IDENTIFIER_REGEX,
  RESERVED_DB_NAMES,
  ValidationError,
  validateDdlIdentifier,
} from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const createProjectDbSchema = z.object({
  serverId: z.string().trim().min(1, "Server is required"),
  databaseName: z
    .string()
    .trim()
    .min(1, "Database name is required")
    .max(128),
  mode: z.enum(["provision", "attach"]).optional().default("provision"),
});

function handleRouteError(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof ReadOnlyServerError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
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

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id: projectId } = await context.params;

    const db = getDb();
    const [project] = db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1)
      .all();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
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

    const parsed = createProjectDbSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        { status: 400 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(parsed.data.serverId);
    const adapter = getAdapter(serverConfig);

    try {
      const now = Date.now();

      if (
        parsed.data.mode === "attach" ||
        !adapter.capabilities.supportsProvisioning
      ) {
        // Attach an existing SQLite / Redis / existing logical DB to this project
        const targetDb =
          serverConfig.engine === "sqlite"
            ? serverConfig.databaseName || parsed.data.databaseName
            : parsed.data.databaseName;
        const connUrl =
          serverConfig.connectionUri ||
          (serverConfig.engine === "sqlite"
            ? targetDb
            : serverConfig.engine === "redis"
            ? `redis://${serverConfig.host || "localhost"}:${
                serverConfig.port || 6379
              }/${targetDb}`
            : `${serverConfig.engine}://${serverConfig.host || "localhost"}:${
                serverConfig.port || 5432
              }/${targetDb}`);

        const [inserted] = db
          .insert(projectDatabases)
          .values({
            id: crypto.randomUUID(),
            projectId,
            serverId: serverConfig.id,
            engine: serverConfig.engine,
            databaseName: targetDb,
            username: serverConfig.username || "local",
            passwordEncrypted: encryptSecret(serverConfig.password || ""),
            connectionUrlEncrypted: encryptSecret(connUrl),
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .all();

        recordAuditLog({
          actor: session.username,
          action: "project.db.attach",
          target: `${project.slug}/${targetDb}`,
          status: "success",
          ip: getClientIp(request.headers),
          details: `Attached ${serverConfig.engine} on "${serverConfig.name}"`,
        });

        return NextResponse.json(
          {
            database: {
              ...toPublicProjectDatabase(inserted),
              serverName: serverConfig.name,
            },
            snippets: buildConnectionSnippets({
              engine: serverConfig.engine,
              connectionUrl: connUrl,
              databaseName: targetDb,
              username: inserted.username,
            }),
          },
          { status: 201 }
        );
      }

      // Provision isolated DB + least-privilege user on shared server
      try {
        assertServerWritable(serverConfig);
      } catch (roErr) {
        recordAuditLog({
          actor: session.username,
          action: "project.db.provision",
          target: `${project.slug}/${parsed.data.databaseName}`,
          status: "blocked",
          ip: getClientIp(request.headers),
          details: "Blocked by Read-Only Safe Mode",
        });
        throw roErr;
      }

      if (
        !DDL_IDENTIFIER_REGEX.test(parsed.data.databaseName) ||
        RESERVED_DB_NAMES.has(parsed.data.databaseName)
      ) {
        throw new ValidationError(
          "Database name must match /^[a-z][a-z0-9_]{1,40}$/ and not be reserved"
        );
      }
      const dbName = validateDdlIdentifier(parsed.data.databaseName, "database");
      const provision = await adapter.provisionProjectDb(dbName);

      const [inserted] = db
        .insert(projectDatabases)
        .values({
          id: crypto.randomUUID(),
          projectId,
          serverId: serverConfig.id,
          engine: serverConfig.engine,
          databaseName: provision.databaseName,
          username: provision.username,
          passwordEncrypted: encryptSecret(provision.password),
          connectionUrlEncrypted: encryptSecret(provision.connectionUrl),
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .all();

      recordAuditLog({
        actor: session.username,
        action: "project.db.provision",
        target: `${project.slug}/${provision.databaseName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Provisioned isolated DB + user "${provision.username}" on "${serverConfig.name}"`,
      });

      return NextResponse.json(
        {
          database: {
            ...toPublicProjectDatabase(inserted),
            serverName: serverConfig.name,
          },
          password: provision.password,
          snippets: buildConnectionSnippets({
            engine: serverConfig.engine,
            connectionUrl: provision.connectionUrl,
            databaseName: provision.databaseName,
            username: provision.username,
          }),
        },
        { status: 201 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
