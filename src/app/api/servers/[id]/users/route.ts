import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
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
import { projectDatabases, projects } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { buildConnectionSnippets } from "@/lib/snippets";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const resetPasswordSchema = z.object({
  username: z.string().trim().min(1, "Username is required").max(80),
  password: z
    .string()
    .min(8, "Custom password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters")
    .refine(
      (val) => !/[\x00-\x1f\x7f]/.test(val),
      "Password cannot contain control characters or NUL bytes"
    )
    .optional()
    .or(z.literal("")),
  database: z.string().trim().max(80).optional(),
});

const dropUserSchema = z.object({
  username: z.string().trim().min(1, "Username is required").max(80),
  confirmName: z.string().trim().min(1, "Confirmation username is required"),
  database: z.string().trim().max(80).optional(),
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

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;
    const database =
      request.nextUrl.searchParams.get("database")?.trim() || undefined;

    const serverConfig = await getServerConfigForAdapter(id);
    const adapter = getAdapter(serverConfig);

    try {
      if (!adapter.listUsers) {
        return NextResponse.json(
          { users: [], supported: false },
          { status: 200 }
        );
      }

      const rawUsers = await adapter.listUsers(database);
      const db = getDb();
      const linkedRows = db
        .select({
          id: projectDatabases.id,
          projectId: projectDatabases.projectId,
          databaseName: projectDatabases.databaseName,
          username: projectDatabases.username,
          projectName: projects.name,
        })
        .from(projectDatabases)
        .leftJoin(projects, eq(projectDatabases.projectId, projects.id))
        .where(eq(projectDatabases.serverId, id))
        .all();

      const linkedByUser = new Map<
        string,
        Array<{
          projectDbId: string;
          projectId: string;
          projectName: string;
          databaseName: string;
        }>
      >();
      for (const row of linkedRows) {
        const list = linkedByUser.get(row.username) ?? [];
        list.push({
          projectDbId: row.id,
          projectId: row.projectId,
          projectName: row.projectName ?? "Project",
          databaseName: row.databaseName,
        });
        linkedByUser.set(row.username, list);
      }

      const users = rawUsers.map((u) => ({
        ...u,
        linkedProjects: linkedByUser.get(u.username) ?? [],
      }));

      return NextResponse.json({ users, supported: true }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = resetPasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid reset payload" },
        { status: 400 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "server.user.reset_password",
        target: `${serverConfig.name}/${parsed.data.username}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);
    try {
      if (!adapter.rotateUserPassword) {
        throw new ValidationError(
          `Password reset is not supported for engine "${adapter.engine}"`
        );
      }

      const db = getDb();
      const matchingProjectDbs = db
        .select()
        .from(projectDatabases)
        .where(
          and(
            eq(projectDatabases.serverId, id),
            eq(projectDatabases.username, parsed.data.username)
          )
        )
        .all();

      const targetDatabase =
        parsed.data.database?.trim() ||
        matchingProjectDbs[0]?.databaseName ||
        serverConfig.databaseName?.trim() ||
        (adapter.engine === "postgres"
          ? "postgres"
          : adapter.engine === "mongodb"
          ? "admin"
          : "mysql");

      const customPassword = parsed.data.password?.trim();
      const newPassword =
        customPassword && customPassword.length > 0
          ? customPassword
          : crypto.randomBytes(18).toString("base64url");

      const { connectionUrl } = await adapter.rotateUserPassword(
        parsed.data.username,
        newPassword,
        targetDatabase
      );

      // Keep any matching project database credentials in sync with the rotated password
      let syncedProjectDbCount = 0;
      for (const projDb of matchingProjectDbs) {
        let syncedUrl = connectionUrl;
        if (projDb.databaseName !== targetDatabase) {
          try {
            const parsedUrl = new URL(connectionUrl);
            parsedUrl.pathname = `/${projDb.databaseName}`;
            if (adapter.engine === "mongodb") {
              parsedUrl.searchParams.set("authSource", projDb.databaseName);
            }
            syncedUrl = parsedUrl.toString();
          } catch {
            syncedUrl = connectionUrl;
          }
        }
        db.update(projectDatabases)
          .set({
            passwordEncrypted: encryptSecret(newPassword),
            connectionUrlEncrypted: encryptSecret(syncedUrl),
            updatedAt: Date.now(),
          })
          .where(eq(projectDatabases.id, projDb.id))
          .run();
        syncedProjectDbCount += 1;
      }

      recordAuditLog({
        actor: session.username,
        action: "server.user.reset_password",
        target: `${serverConfig.name}/${parsed.data.username}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: customPassword
          ? `Set custom password for user "${parsed.data.username}"${
              syncedProjectDbCount > 0
                ? ` (synced ${syncedProjectDbCount} project DB vault record(s))`
                : ""
            }`
          : `Generated new password for user "${parsed.data.username}"${
              syncedProjectDbCount > 0
                ? ` (synced ${syncedProjectDbCount} project DB vault record(s))`
                : ""
            }`,
      });

      return NextResponse.json(
        {
          username: parsed.data.username,
          password: newPassword,
          databaseName: targetDatabase,
          syncedProjectDbCount,
          snippets: buildConnectionSnippets({
            engine: serverConfig.engine,
            connectionUrl,
            databaseName: targetDatabase,
            username: parsed.data.username,
          }),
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

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = dropUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid drop payload" },
        { status: 400 }
      );
    }

    if (parsed.data.confirmName !== parsed.data.username) {
      return NextResponse.json(
        { error: "Confirmation username does not match" },
        { status: 400 }
      );
    }

    const protectedUsers = new Set([
      "postgres",
      "root",
      "admin",
      "mariadb.sys",
      "mysql.sys",
      "mysql.session",
      "mysql.infoschema",
    ]);
    if (protectedUsers.has(parsed.data.username.toLowerCase())) {
      return NextResponse.json(
        { error: `Cannot drop protected system user "${parsed.data.username}"` },
        { status: 400 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(id);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "server.user.drop",
        target: `${serverConfig.name}/${parsed.data.username}`,
        status: "blocked",
        ip: getClientIp(request.headers),
        details: "Blocked by Read-Only Safe Mode",
      });
      throw roErr;
    }

    const adapter = getAdapter(serverConfig);
    try {
      if (!adapter.dropUser) {
        throw new ValidationError(
          `Dropping users is not supported for engine "${adapter.engine}"`
        );
      }

      await adapter.dropUser(parsed.data.username, parsed.data.database);

      recordAuditLog({
        actor: session.username,
        action: "server.user.drop",
        target: `${serverConfig.name}/${parsed.data.username}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: `Dropped user "${parsed.data.username}"`,
      });

      return NextResponse.json({ deleted: true }, { status: 200 });
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
