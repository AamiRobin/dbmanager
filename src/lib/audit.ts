import crypto from "node:crypto";
import { getDb } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { sanitizeErrorMessage } from "@/lib/security";

export interface AuditLogInput {
  actor: string;
  action: string;
  target?: string | null;
  status: "success" | "failure" | "blocked";
  ip?: string | null;
  details?: string | null;
}

export function recordAuditLog(input: AuditLogInput): void {
  try {
    const db = getDb();
    const safeDetails = input.details
      ? sanitizeErrorMessage(input.details)
      : null;

    db.insert(auditLogs)
      .values({
        id: crypto.randomUUID(),
        actor: input.actor.slice(0, 120),
        action: input.action.slice(0, 80),
        target: input.target ? input.target.slice(0, 200) : null,
        status: input.status,
        ip: input.ip ? input.ip.slice(0, 64) : null,
        details: safeDetails,
        createdAt: Date.now(),
      })
      .run();
  } catch {
    // Audit logging must never crash primary request flow
  }
}
