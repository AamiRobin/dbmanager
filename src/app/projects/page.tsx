import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ProjectsManager,
  type ProjectWithDbs,
} from "@/components/workspace/projects-manager";
import { AuthConfigError, UnauthorizedError, requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  projectDatabases,
  projects,
  servers,
  toPublicProjectDatabase,
} from "@/lib/db/schema";

function ProjectsSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-96" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-8 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

async function ProjectsContent() {
  try {
    await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof AuthConfigError) {
      redirect("/login?from=/projects");
    }
    throw err;
  }

  const db = getDb();
  const allProjects = db
    .select()
    .from(projects)
    .orderBy(desc(projects.createdAt))
    .all();
  const allDbs = db.select().from(projectDatabases).all();
  const allServers = db.select().from(servers).all();
  const serverNames = new Map(allServers.map((s) => [s.id, s.name]));

  const items: ProjectWithDbs[] = allProjects.map((project) => ({
    ...project,
    databases: allDbs
      .filter((d) => d.projectId === project.id)
      .map((d) => ({
        ...toPublicProjectDatabase(d),
        serverName: serverNames.get(d.serverId) ?? "Unknown Server",
      })),
  }));

  return <ProjectsManager initialProjects={items} />;
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<ProjectsSkeleton />}>
      <ProjectsContent />
    </Suspense>
  );
}
