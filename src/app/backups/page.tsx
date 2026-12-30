import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BackupsManager } from "@/components/workspace/backups-manager";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { ensureDefaultLocalDestination } from "@/lib/backups";
import { getDb } from "@/lib/db";
import {
  backupDestinations,
  backupRuns,
  backupSchedules,
  servers,
  toPublicBackupDestination,
  toPublicServer,
} from "@/lib/db/schema";

function BackupsSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <Skeleton className="h-9 w-56" />
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}

async function BackupsContent() {
  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect("/login?from=/backups");
    }
    throw err;
  }

  ensureDefaultLocalDestination();
  const db = getDb();

  const allDests = db
    .select()
    .from(backupDestinations)
    .orderBy(desc(backupDestinations.createdAt))
    .all();
  const allSchedules = db
    .select()
    .from(backupSchedules)
    .orderBy(desc(backupSchedules.createdAt))
    .all();
  const allRuns = db
    .select()
    .from(backupRuns)
    .orderBy(desc(backupRuns.createdAt))
    .limit(100)
    .all();
  const allServers = db
    .select()
    .from(servers)
    .orderBy(desc(servers.createdAt))
    .all();

  const serverMap = new Map(allServers.map((s) => [s.id, s.name]));
  const destMap = new Map(allDests.map((d) => [d.id, d.name]));

  return (
    <BackupsManager
      initialDestinations={allDests.map(toPublicBackupDestination)}
      initialSchedules={allSchedules.map((s) => ({
        ...s,
        serverName: serverMap.get(s.serverId) ?? "Unknown Server",
        destinationName: destMap.get(s.destinationId) ?? "Unknown",
      }))}
      initialRuns={allRuns.map((r) => ({
        ...r,
        localPath: null,
        serverName: serverMap.get(r.serverId) ?? "Unknown Server",
        destinationName: r.destinationId
          ? destMap.get(r.destinationId) ?? "Local"
          : "On-demand",
      }))}
      servers={allServers.map(toPublicServer)}
    />
  );
}

export default function BackupsPage() {
  return (
    <Suspense fallback={<BackupsSkeleton />}>
      <BackupsContent />
    </Suspense>
  );
}
