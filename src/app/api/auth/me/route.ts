import { NextResponse } from "next/server";
import {
  AuthConfigError,
  UnauthorizedError,
  requireSession,
} from "@/lib/auth";

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json(
      { authenticated: true, username: session.username },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof AuthConfigError) {
      console.error("[auth] Configuration error:", err.message);
      return NextResponse.json(
        { error: "Server authentication is misconfigured" },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}
