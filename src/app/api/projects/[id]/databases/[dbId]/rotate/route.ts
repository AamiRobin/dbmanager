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
import { projectDatabases } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  ReadOnlyServerError,
  assertServerWritable,
  sanitizeErrorMessage,
} from "@/lib/security";
import { buildConnectionSnippets } from "@/lib/snippets";
import { ValidationError } from "@/lib/validators";

type RouteContext = {
  params: Promise<{ id: string; dbId: string }>;
};

const rotateBodySchema = z
  .object({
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
  })
  .optional();

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id: projectId, dbId } = await context.params;

    let customPassword: string | undefined;
    const rawText = await request.text().catch(() => "");
    if (rawText.trim().length > 0) {
      let rawBody: unknown;
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return NextResponse.json(
          { error: "Invalid JSON request body" },
          { status: 400 }
        );
      }
      const parsed = rotateBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ?? "Invalid password payload",
          },
          { status: 400 }
        );
      }
      const trimmed = parsed.data?.password?.trim();
      if (trimmed) {
        customPassword = trimmed;
      }
    }

    const db = getDb();

    const [row] = db
      .select()
      .from(projectDatabases)
      .where(
        and(
          eq(projectDatabases.id, dbId),
          eq(projectDatabases.projectId, projectId)
        )
      )
      .limit(1)
      .all();

    if (!row) {
      return NextResponse.json(
        { error: "Project database not found" },
        { status: 404 }
      );
    }

    const serverConfig = await getServerConfigForAdapter(row.serverId);
    try {
      assertServerWritable(serverConfig);
    } catch (roErr) {
      recordAuditLog({
        actor: session.username,
        action: "project.db.rotate",
        target: `${serverConfig.name}/${row.databaseName}`,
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

      const newPassword =
        customPassword ?? crypto.randomBytes(18).toString("base64url");
      const { connectionUrl } = await adapter.rotateUserPassword(
        row.username,
        newPassword,
        row.databaseName
      );

      db.update(projectDatabases)
        .set({
          passwordEncrypted: encryptSecret(newPassword),
          connectionUrlEncrypted: encryptSecret(connectionUrl),
          updatedAt: Date.now(),
        })
        .where(eq(projectDatabases.id, row.id))
        .run();

      recordAuditLog({
        actor: session.username,
        action: "project.db.rotate",
        target: `${serverConfig.name}/${row.databaseName}`,
        status: "success",
        ip: getClientIp(request.headers),
        details: customPassword
          ? `Set custom password for user "${row.username}"`
          : `Rotated password for user "${row.username}"`,
      });

      return NextResponse.json(
        {
          username: row.username,
          password: newPassword,
          databaseName: row.databaseName,
          snippets: buildConnectionSnippets({
            engine: row.engine,
            connectionUrl,
            databaseName: row.databaseName,
            username: row.username,
          }),
        },
        { status: 200 }
      );
    } finally {
      await adapter.close().catch(() => {});
    }
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof ReadOnlyServerError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof ServerNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof AuthConfigError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }
}
