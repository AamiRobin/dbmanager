import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ServersManager } from "@/components/workspace/servers-manager";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { servers, toPublicServer } from "@/lib/db/schema";

function ServersSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-9 w-32" />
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

async function ServersContent() {
  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect("/login?from=/servers");
    }
    throw err;
  }

  const db = getDb();
  const rows = db
    .select()
    .from(servers)
    .orderBy(desc(servers.createdAt))
    .all();

  const publicServers = rows.map(toPublicServer);
  return <ServersManager initialServers={publicServers} />;
}

export default function ServersPage() {
  return (
    <Suspense fallback={<ServersSkeleton />}>
      <ServersContent />
    </Suspense>
  );
}
