import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { getAdapterCapabilities } from "@/lib/adapters";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { servers, toPublicServer } from "@/lib/db/schema";

function WorkspaceSkeleton() {
  return (
    <div className="flex h-[calc(100svh-3rem)] md:h-[calc(100svh-4rem-2px)] w-full flex-col">
      <div className="flex flex-1 min-h-0">
        <div className="w-60 space-y-3 border-r bg-muted/20 p-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-5/6" />
          <Skeleton className="h-7 w-4/6" />
        </div>
        <div className="flex-1 space-y-4 p-4">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </div>
  );
}

async function WorkspaceContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ db?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);

  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect(`/login?from=${encodeURIComponent(`/servers/${id}`)}`);
    }
    throw err;
  }

  const db = getDb();
  const [row] = db
    .select()
    .from(servers)
    .where(eq(servers.id, id))
    .limit(1)
    .all();

  if (!row) {
    notFound();
  }

  const publicServer = toPublicServer(row);
  const capabilities = getAdapterCapabilities(row.engine);

  return (
    <WorkspaceShell
      server={publicServer}
      capabilities={capabilities}
      initialDatabase={sp.db}
    />
  );
}

export default function ServerWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ db?: string }>;
}) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <WorkspaceContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
