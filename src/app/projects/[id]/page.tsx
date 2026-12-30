import { Suspense } from "react";
import { desc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ProjectDetail,
  type ProjectDetailData,
} from "@/components/workspace/project-detail";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  projectDatabases,
  projects,
  servers,
  toPublicProjectDatabase,
  toPublicServer,
} from "@/lib/db/schema";

function ProjectDetailSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    </div>
  );
}

async function ProjectDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect(`/login?from=${encodeURIComponent(`/projects/${id}`)}`);
    }
    throw err;
  }

  const db = getDb();
  const [project] = db
    .select()
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1)
    .all();

  if (!project) {
    notFound();
  }

  const allServers = db
    .select()
    .from(servers)
    .orderBy(desc(servers.createdAt))
    .all();
  const serverById = new Map(allServers.map((s) => [s.id, s]));

  const dbs = db
    .select()
    .from(projectDatabases)
    .where(eq(projectDatabases.projectId, id))
    .orderBy(desc(projectDatabases.createdAt))
    .all();

  const detail: ProjectDetailData = {
    ...project,
    databases: dbs.map((d) => {
      const srv = serverById.get(d.serverId);
      return {
        ...toPublicProjectDatabase(d),
        serverName: srv?.name ?? "Unknown Server",
        serverReadOnly: Boolean(srv?.readOnly),
      };
    }),
  };

  return (
    <ProjectDetail
      initialProject={detail}
      availableServers={allServers.map(toPublicServer)}
    />
  );
}

export default function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<ProjectDetailSkeleton />}>
      <ProjectDetailContent params={params} />
    </Suspense>
  );
}
