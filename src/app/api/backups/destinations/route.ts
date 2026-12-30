import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";
import { ensureDefaultLocalDestination } from "@/lib/backups";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import {
  backupDestinations,
  backupSchedules,
  toPublicBackupDestination,
} from "@/lib/db/schema";
import { getClientIp } from "@/lib/rate-limit";
import {
  validateS3Bucket,
  validateS3Endpoint,
  validateS3Region,
} from "@/lib/s3";
import { sanitizeErrorMessage } from "@/lib/security";
import { ValidationError } from "@/lib/validators";

const createDestinationSchema = z.object({
  name: z.string().trim().min(1, "Destination name is required").max(100),
  type: z.enum(["local", "s3"]),
  bucket: z.string().trim().max(255).nullable().optional(),
  region: z.string().trim().max(100).nullable().optional(),
  endpoint: z.string().trim().max(500).nullable().optional(),
  prefix: z.string().trim().max(200).nullable().optional(),
  accessKey: z.string().trim().max(500).nullable().optional(),
  secretKey: z.string().max(1000).nullable().optional(),
});

export async function GET() {
  try {
    await requireSession();
    ensureDefaultLocalDestination();
    const db = getDb();
    const rows = db
      .select()
      .from(backupDestinations)
      .orderBy(desc(backupDestinations.createdAt))
      .all();

    return NextResponse.json(
      { destinations: rows.map(toPublicBackupDestination) },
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

export async function POST(request: NextRequest) {
  try {
    const session = await requireSession();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = createDestinationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid destination payload",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    let validatedBucket: string | null = data.bucket || null;
    let validatedRegion: string | null = data.region || null;
    let validatedEndpoint: string | null = data.endpoint || null;
    const cleanPrefix = (data.prefix || "dbmanager-backups").replace(/^\/+|\/+$/g, "");
    if (cleanPrefix.split("/").some((seg) => seg === "..")) {
      return NextResponse.json(
        { error: "Backup prefix cannot contain '..' segments" },
        { status: 400 }
      );
    }

    if (data.type === "s3") {
      if (!data.bucket || !data.accessKey || !data.secretKey) {
        return NextResponse.json(
          { error: "S3/R2 destinations require bucket, access key, and secret key" },
          { status: 400 }
        );
      }
      validatedBucket = validateS3Bucket(data.bucket);
      validatedRegion = validateS3Region(data.region || "auto");
      validatedEndpoint = validateS3Endpoint(data.endpoint);
    }

    const now = Date.now();
    const db = getDb();
    const [created] = db
      .insert(backupDestinations)
      .values({
        id: crypto.randomUUID(),
        name: data.name,
        type: data.type,
        bucket: validatedBucket,
        region: validatedRegion,
        endpoint: validatedEndpoint,
        prefix: cleanPrefix || "dbmanager-backups",
        accessKeyEncrypted:
          data.accessKey ? encryptSecret(data.accessKey) : null,
        secretKeyEncrypted:
          data.secretKey ? encryptSecret(data.secretKey) : null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();

    recordAuditLog({
      actor: session.username,
      action: "backup.destination.create",
      target: `${created.name} (${created.type})`,
      status: "success",
      ip: getClientIp(request.headers),
    });

    return NextResponse.json(
      { destination: toPublicBackupDestination(created) },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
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

export async function DELETE(request: NextRequest) {
  try {
    const session = await requireSession();
    const id = request.nextUrl.searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json(
        { error: "Query parameter 'id' is required" },
        { status: 400 }
      );
    }
    if (id === "local-default") {
      return NextResponse.json(
        { error: "Cannot delete the built-in Local Volume destination" },
        { status: 400 }
      );
    }

    const db = getDb();
    const activeSchedules = db
      .select({ id: backupSchedules.id })
      .from(backupSchedules)
      .where(eq(backupSchedules.destinationId, id))
      .all();

    if (activeSchedules.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot delete destination while ${activeSchedules.length} backup schedule(s) reference it. Delete those schedules first.`,
        },
        { status: 409 }
      );
    }

    const deleted = db
      .delete(backupDestinations)
      .where(eq(backupDestinations.id, id))
      .returning({ id: backupDestinations.id, name: backupDestinations.name })
      .all();

    if (deleted.length === 0) {
      return NextResponse.json(
        { error: "Destination not found" },
        { status: 404 }
      );
    }

    recordAuditLog({
      actor: session.username,
      action: "backup.destination.delete",
      target: deleted[0].name,
      status: "success",
      ip: getClientIp(request.headers),
    });

    return NextResponse.json({ ok: true, id }, { status: 200 });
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
