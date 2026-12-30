import { eq } from "drizzle-orm";
import { recordAuditLog } from "@/lib/audit";
import { executeBackupRun } from "@/lib/backups";
import { getDb } from "@/lib/db";
import { backupSchedules } from "@/lib/db/schema";
import { sanitizeErrorMessage } from "@/lib/security";

const STRICT_INT_REGEX = /^\d+$/;

function parseStrictInt(raw: string): number | null {
  if (!STRICT_INT_REGEX.test(raw)) return null;
  const val = Number.parseInt(raw, 10);
  return Number.isFinite(val) ? val : null;
}

function parseCronFieldValues(
  field: string,
  min: number,
  max: number,
  mapValue?: (v: number) => number
): Set<number> | null {
  const result = new Set<number>();
  const parts = field.split(",");
  if (parts.length === 0) return null;

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;

    const slashSegments = part.split("/");
    if (slashSegments.length > 2) return null;

    const rangeExpr = slashSegments[0];
    let step = 1;
    if (slashSegments.length === 2) {
      const parsedStep = parseStrictInt(slashSegments[1]);
      if (parsedStep === null || parsedStep <= 0) return null;
      step = parsedStep;
    }

    if (rangeExpr === "*") {
      for (let v = min; v <= max; v += step) {
        result.add(mapValue ? mapValue(v) : v);
      }
      continue;
    }

    if (rangeExpr.includes("-")) {
      const dashSegments = rangeExpr.split("-");
      if (dashSegments.length !== 2) return null;
      const start = parseStrictInt(dashSegments[0]);
      const end = parseStrictInt(dashSegments[1]);
      if (
        start === null ||
        end === null ||
        start < min ||
        end > max ||
        start > end
      ) {
        return null;
      }
      for (let v = start; v <= end; v += step) {
        result.add(mapValue ? mapValue(v) : v);
      }
      continue;
    }

    const exact = parseStrictInt(rangeExpr);
    if (exact === null || exact < min || exact > max) {
      return null;
    }
    if (slashSegments.length === 2) {
      for (let v = exact; v <= max; v += step) {
        result.add(mapValue ? mapValue(v) : v);
      }
    } else {
      result.add(mapValue ? mapValue(exact) : exact);
    }
  }

  return result.size > 0 ? result : null;
}

export function isValidCronExpression(expr: string): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minField, hourField, domField, monField, dowField] = fields;
  return (
    parseCronFieldValues(minField, 0, 59) !== null &&
    parseCronFieldValues(hourField, 0, 23) !== null &&
    parseCronFieldValues(domField, 1, 31) !== null &&
    parseCronFieldValues(monField, 1, 12) !== null &&
    parseCronFieldValues(dowField, 0, 7, (v) => (v === 7 ? 0 : v)) !== null
  );
}

/**
 * Evaluates a standard 5-field UTC cron expression:
 * `minute hour dayOfMonth month dayOfWeek` (0 or 7 = Sunday)
 */
export function matchesCronExpression(expr: string, date: Date): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;

  const [minField, hourField, domField, monField, dowField] = fields;
  const mins = parseCronFieldValues(minField, 0, 59);
  const hours = parseCronFieldValues(hourField, 0, 23);
  const doms = parseCronFieldValues(domField, 1, 31);
  const mons = parseCronFieldValues(monField, 1, 12);
  const dows = parseCronFieldValues(dowField, 0, 7, (v) => (v === 7 ? 0 : v));

  if (!mins || !hours || !doms || !mons || !dows) return false;

  if (!mins.has(date.getUTCMinutes())) return false;
  if (!hours.has(date.getUTCHours())) return false;
  if (!mons.has(date.getUTCMonth() + 1)) return false;

  const domWildcard = domField === "*";
  const dowWildcard = dowField === "*";
  const domMatch = doms.has(date.getUTCDate());
  const dowMatch = dows.has(date.getUTCDay());

  if (domWildcard && dowWildcard) return true;
  if (domWildcard) return dowMatch;
  if (dowWildcard) return domMatch;
  return domMatch || dowMatch;
}

let isTickRunning = false;

export async function runDueBackupSchedules(
  nowDate: Date = new Date()
): Promise<{
  checked: number;
  triggered: number;
  succeeded: number;
  failed: number;
}> {
  if (isTickRunning) {
    return { checked: 0, triggered: 0, succeeded: 0, failed: 0 };
  }

  isTickRunning = true;
  let checked = 0;
  let triggered = 0;
  let succeeded = 0;
  let failed = 0;

  try {
    const db = getDb();
    const enabledSchedules = db
      .select()
      .from(backupSchedules)
      .where(eq(backupSchedules.enabled, true))
      .all();

    checked = enabledSchedules.length;
    const currentMinuteFloor = Math.floor(nowDate.getTime() / 60_000) * 60_000;

    for (const sched of enabledSchedules) {
      if (!matchesCronExpression(sched.cronExpression, nowDate)) {
        continue;
      }
      // Prevent running more than once within the same UTC minute
      if (sched.lastRunAt && sched.lastRunAt >= currentMinuteFloor) {
        continue;
      }

      triggered += 1;
      try {
        const run = await executeBackupRun({
          serverId: sched.serverId,
          databaseName: sched.databaseName,
          destinationId: sched.destinationId,
          format: sched.format,
          projectId: sched.projectId,
          scheduleId: sched.id,
          retentionCount: sched.retentionCount,
        });

        if (run.status === "success") {
          succeeded += 1;
        } else {
          failed += 1;
        }

        recordAuditLog({
          actor: "scheduler",
          action: "backup.schedule.run",
          target: `${sched.databaseName} (${sched.cronExpression})`,
          status: run.status === "success" ? "success" : "failure",
          details:
            run.status === "success"
              ? `Saved ${run.fileName} (${run.sizeBytes} bytes)`
              : run.errorMessage,
        });
      } catch (err) {
        failed += 1;
        recordAuditLog({
          actor: "scheduler",
          action: "backup.schedule.run",
          target: `${sched.databaseName} (${sched.cronExpression})`,
          status: "failure",
          details: sanitizeErrorMessage(err),
        });
      }
    }
  } finally {
    isTickRunning = false;
  }

  return { checked, triggered, succeeded, failed };
}

const globalForScheduler = globalThis as typeof globalThis & {
  __dbmanagerBackupScheduler?: ReturnType<typeof setInterval>;
};

export function startBackupScheduler(): void {
  if (
    process.env.NODE_ENV === "test" ||
    process.env.DISABLE_BACKUP_SCHEDULER === "true"
  ) {
    return;
  }
  if (globalForScheduler.__dbmanagerBackupScheduler) {
    return;
  }

  // Tick every 60 seconds aligned roughly to minute boundaries; unref() so clean exit is never blocked
  const timer = setInterval(() => {
    void runDueBackupSchedules().catch((err) => {
      console.error("[scheduler] Backup tick error:", sanitizeErrorMessage(err));
    });
  }, 60_000);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
  globalForScheduler.__dbmanagerBackupScheduler = timer;
}

export function stopBackupScheduler(): void {
  if (globalForScheduler.__dbmanagerBackupScheduler) {
    clearInterval(globalForScheduler.__dbmanagerBackupScheduler);
    globalForScheduler.__dbmanagerBackupScheduler = undefined;
  }
}
