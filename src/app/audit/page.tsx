import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AuditLogViewer } from "@/components/workspace/audit-log-viewer";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";

function AuditSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-9 w-24" />
      </div>
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}

async function AuditContent() {
  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect("/login?from=/audit");
    }
    throw err;
  }

  const db = getDb();
  const rows = db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(200)
    .all();

  return <AuditLogViewer initialLogs={rows} />;
}

export default function AuditPage() {
  return (
    <Suspense fallback={<AuditSkeleton />}>
      <AuditContent />
    </Suspense>
  );
}
