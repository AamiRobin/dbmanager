import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { projectDatabases } from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/security";
import { buildConnectionSnippets } from "@/lib/snippets";

type RouteContext = {
  params: Promise<{ id: string; dbId: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireSession();
    const { id: projectId, dbId } = await context.params;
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

    const connectionUrl = decryptSecret(row.connectionUrlEncrypted);
    const password = decryptSecret(row.passwordEncrypted);

    recordAuditLog({
      actor: session.username,
      action: "project.db.credentials.reveal",
      target: row.databaseName,
      status: "success",
      ip: getClientIp(request.headers),
      details: `Revealed connection snippets for user "${row.username}"`,
    });

    return NextResponse.json(
      {
        username: row.username,
        password,
        databaseName: row.databaseName,
        engine: row.engine,
        snippets: buildConnectionSnippets({
          engine: row.engine,
          connectionUrl,
          databaseName: row.databaseName,
          username: row.username,
        }),
      },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
