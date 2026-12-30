import fs from "node:fs";
import { NextResponse, connection } from "next/server";
import { getDataDir, getSqliteClient } from "@/lib/db";

export async function GET() {
  await connection();
  try {
    const sqlite = getSqliteClient();
    sqlite.prepare("SELECT 1").get();
    fs.accessSync(getDataDir(), fs.constants.W_OK);
    return NextResponse.json({ ok: true, status: "healthy" }, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        status: "unhealthy",
        error: "Metadata database check failed",
      },
      { status: 503 }
    );
  }
}
