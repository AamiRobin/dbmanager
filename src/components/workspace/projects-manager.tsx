"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowUpRight,
  Database,
  FolderKanban,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import type {
  DbEngine,
  ProjectRow,
  PublicProjectDatabase,
} from "@/lib/db/schema";

export interface ProjectWithDbs extends ProjectRow {
  databases: Array<PublicProjectDatabase & { serverName: string }>;
}

const ENV_BADGE: Record<ProjectRow["environment"], string> = {
  production:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  staging:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  development:
    "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
};

const ENGINE_DOT: Record<DbEngine, string> = {
  postgres: "bg-blue-500",
  mariadb: "bg-amber-500",
  mysql: "bg-orange-500",
  mongodb: "bg-emerald-500",
  redis: "bg-rose-500",
  sqlite: "bg-violet-500",
};

export function ProjectsManager({
  initialProjects,
}: {
  initialProjects: ProjectWithDbs[];
}) {
  const router = useRouter();
  const [projects, setProjects] =
    React.useState<ProjectWithDbs[]>(initialProjects);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [environment, setEnvironment] =
    React.useState<ProjectRow["environment"]>("production");
  const [description, setDescription] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<ProjectWithDbs | null>(null);

  const filtered = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  const totalProvisioned = projects.reduce(
    (sum, p) => sum + p.databases.length,
    0
  );
  const prodCount = projects.filter((p) => p.environment === "production").length;

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() || undefined,
          environment,
          description: description.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        project?: ProjectWithDbs;
        error?: string;
      };
      if (!res.ok || !data.project) {
        setError(data.error ?? "Failed to create project");
        return;
      }
      setProjects((prev) => [data.project!, ...prev]);
      setDialogOpen(false);
      setName("");
      setSlug("");
      setDescription("");
      toast.success(`Created project "${data.project.name}"`);
      router.push(`/projects/${data.project.id}`);
    } catch {
      setError("Network error creating project");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/projects/${deleteTarget.id}`, {
      method: "DELETE",
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to delete project");
    }
    setProjects((prev) => prev.filter((p) => p.id !== deleteTarget.id));
    toast.success(`Deleted project "${deleteTarget.name}"`);
    router.refresh();
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">
            Organize isolated databases, scoped credentials, connection snippets,
            and backups per application—like Neon or Supabase on your own Dokploy
            servers.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setError(null);
            setDialogOpen(true);
          }}
        >
          <Plus className="size-4" />
          New Project
        </Button>
      </div>

      {projects.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Projects</CardDescription>
                <FolderKanban className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {projects.length}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              {prodCount} production · {projects.length - prodCount} non-prod
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Project Databases</CardDescription>
                <Database className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {totalProvisioned}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              Isolated DBs with unique credentials
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Credential Vault</CardDescription>
                <Layers className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold">
                AES-256-GCM
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              1-click .env / Prisma / Drizzle snippets & rotation
            </CardFooter>
          </Card>
        </div>
      )}

      {projects.length === 0 ? (
        <Card className="border-dashed py-12">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border bg-muted/50">
              <FolderKanban className="size-6 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold">
                Create your first project
              </h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Group each app&apos;s isolated Postgres, MariaDB, MongoDB,
                Redis, or SQLite databases together—with dedicated usernames,
                passwords, copyable{" "}
                <code className="font-mono text-xs text-foreground">
                  DATABASE_URL
                </code>{" "}
                snippets, and 1-click backups.
              </p>
            </div>
            <div className="pt-2">
              <Button type="button" onClick={() => setDialogOpen(true)}>
                <Plus className="size-4" />
                New Project
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              className="h-9 pl-8 text-sm"
            />
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((project) => (
              <Card
                key={project.id}
                className="flex min-w-0 flex-col justify-between gap-4 overflow-hidden shadow-xs transition-colors hover:border-foreground/20"
              >
                <CardHeader className="min-w-0 space-y-2 pb-0">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="truncate text-base font-semibold">
                        {project.name}
                      </CardTitle>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {project.slug}
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className={`shrink-0 capitalize text-[11px] font-normal ${ENV_BADGE[project.environment]}`}
                    >
                      {project.environment}
                    </Badge>
                  </div>
                  {project.description && (
                    <CardDescription className="line-clamp-2 text-xs">
                      {project.description}
                    </CardDescription>
                  )}
                </CardHeader>

                <CardContent className="space-y-2 text-xs">
                  {project.databases.length === 0 ? (
                    <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2.5 text-muted-foreground">
                      No databases attached yet
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {project.databases.slice(0, 3).map((dbItem) => (
                        <div
                          key={dbItem.id}
                          className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`size-2 shrink-0 rounded-full ${ENGINE_DOT[dbItem.engine]}`}
                            />
                            <span className="truncate font-mono font-medium">
                              {dbItem.databaseName.split("/").pop()}
                            </span>
                          </div>
                          <Badge
                            variant="outline"
                            className="h-4 shrink-0 px-1.5 font-mono text-[10px] uppercase"
                          >
                            {dbItem.engine}
                          </Badge>
                        </div>
                      ))}
                      {project.databases.length > 3 && (
                        <p className="text-[11px] text-muted-foreground">
                          +{project.databases.length - 3} more database(s)
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>

                <CardFooter className="flex items-center gap-2 border-t pt-4">
                  <Button asChild size="sm" className="flex-1">
                    <Link href={`/projects/${project.id}`}>
                      <span>Manage Project</span>
                      <ArrowUpRight className="size-4" />
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Delete project ${project.name}`}
                    onClick={() => setDeleteTarget(project)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Project</DialogTitle>
            <DialogDescription>
              Group isolated databases, credentials, and backups for a Dokploy
              app or service.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="proj-name">Project Name</Label>
              <Input
                id="proj-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Billing API"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="proj-slug">Slug (optional)</Label>
                <Input
                  id="proj-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="billing_api"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="proj-env">Environment</Label>
                <Select
                  value={environment}
                  onValueChange={(v) =>
                    setEnvironment(v as ProjectRow["environment"])
                  }
                >
                  <SelectTrigger id="proj-env" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="production">Production</SelectItem>
                    <SelectItem value="staging">Staging</SelectItem>
                    <SelectItem value="development">Development</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="proj-desc">Description (optional)</Label>
              <Textarea
                id="proj-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Handles subscriptions and invoices on Dokploy"
              />
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Creating...
                  </>
                ) : (
                  "Create Project"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmNameDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Project"
        description="Removes the project grouping from DB Manager. To drop actual databases, deprovision them inside the project first."
        targetName={deleteTarget?.name ?? ""}
        targetLabel="project name"
        confirmLabel="Delete Project"
        onConfirm={handleDelete}
      />
    </div>
  );
}
