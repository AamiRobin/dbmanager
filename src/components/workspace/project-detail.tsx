"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Database,
  DatabaseZap,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import type {
  ProjectRow,
  PublicProjectDatabase,
  PublicServer,
} from "@/lib/db/schema";
import { copyToClipboard } from "@/lib/clipboard";
import type { ConnectionSnippets } from "@/lib/snippets";

export interface ProjectDetailDb extends PublicProjectDatabase {
  serverName: string;
  serverReadOnly: boolean;
}

export interface ProjectDetailData extends ProjectRow {
  databases: ProjectDetailDb[];
}

function CopySnippetBox({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  const [copied, setCopied] = React.useState(false);

  async function handleCopy() {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(true);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error("Clipboard unavailable — please select and copy manually");
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={handleCopy}
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-emerald-500" />
              Copied
            </>
          ) : (
            <>
              <Copy className="size-3.5" />
              Copy
            </>
          )}
        </Button>
      </div>
      <pre className="max-h-40 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all select-all">
        {value}
      </pre>
    </div>
  );
}

export function ProjectDetail({
  initialProject,
  availableServers,
}: {
  initialProject: ProjectDetailData;
  availableServers: PublicServer[];
}) {
  const router = useRouter();
  const [project, setProject] = React.useState(initialProject);

  // Add / Provision DB dialog
  const [addOpen, setAddOpen] = React.useState(false);
  const [selectedServerId, setSelectedServerId] = React.useState(
    availableServers[0]?.id ?? ""
  );
  const [dbNameInput, setDbNameInput] = React.useState(
    `${initialProject.slug}_db`
  );
  const [mode, setMode] = React.useState<"provision" | "attach">("provision");
  const [adding, setAdding] = React.useState(false);
  const [addError, setAddError] = React.useState<string | null>(null);

  // Credentials modal
  const [credsOpen, setCredsOpen] = React.useState(false);
  const [credsLoading, setCredsLoading] = React.useState(false);
  const [credsData, setCredsData] = React.useState<{
    databaseName: string;
    username: string;
    password: string;
    snippets: ConnectionSnippets;
  } | null>(null);
  const [rotatingId, setRotatingId] = React.useState<string | null>(null);

  // Reset Password modal (supports auto-generate OR custom password)
  const [resetTarget, setResetTarget] =
    React.useState<ProjectDetailDb | null>(null);
  const [resetMode, setResetMode] = React.useState<"auto" | "custom">("auto");
  const [customResetPassword, setCustomResetPassword] = React.useState("");
  const [showCustomResetPw, setShowCustomResetPw] = React.useState(false);
  const [resetError, setResetError] = React.useState<string | null>(null);

  // Edit Project modal
  const [editOpen, setEditOpen] = React.useState(false);
  const [editName, setEditName] = React.useState(initialProject.name);
  const [editEnv, setEditEnv] = React.useState<ProjectRow["environment"]>(
    initialProject.environment
  );
  const [editDesc, setEditDesc] = React.useState(
    initialProject.description ?? ""
  );
  const [editSaving, setEditSaving] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);

  // Restore modal
  const [restoreTarget, setRestoreTarget] =
    React.useState<ProjectDetailDb | null>(null);
  const [restoreFileText, setRestoreFileText] = React.useState("");
  const [restoreFormat, setRestoreFormat] = React.useState<"sql" | "json">("sql");
  const [restoring, setRestoring] = React.useState(false);

  // Deprovision confirm dialog
  const [removeTarget, setRemoveTarget] =
    React.useState<ProjectDetailDb | null>(null);
  const [dropRemote, setDropRemote] = React.useState(true);

  const selectedServer = availableServers.find((s) => s.id === selectedServerId);
  const serverSupportsProvision =
    selectedServer &&
    ["postgres", "mariadb", "mysql", "mongodb"].includes(selectedServer.engine);

  async function handleAddDb(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedServerId) return;
    setAdding(true);
    setAddError(null);

    try {
      const effectiveMode = serverSupportsProvision ? mode : "attach";
      const res = await fetch(`/api/projects/${project.id}/databases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: selectedServerId,
          databaseName: dbNameInput.trim(),
          mode: effectiveMode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        database?: ProjectDetailDb;
        password?: string;
        snippets?: ConnectionSnippets;
        error?: string;
      };
      if (!res.ok || !data.database) {
        setAddError(data.error ?? "Failed to add database");
        return;
      }

      const srv = availableServers.find((s) => s.id === selectedServerId);
      const nextDb: ProjectDetailDb = {
        ...data.database,
        serverName: srv?.name ?? data.database.serverName,
        serverReadOnly: Boolean(srv?.readOnly),
      };
      setProject((prev) => ({
        ...prev,
        databases: [nextDb, ...prev.databases],
      }));
      setAddOpen(false);
      toast.success(
        effectiveMode === "provision"
          ? `Provisioned "${nextDb.databaseName}" with isolated user "${nextDb.username}"`
          : `Attached "${nextDb.databaseName}" to project`
      );
      if (data.snippets) {
        setCredsData({
          databaseName: nextDb.databaseName,
          username: nextDb.username,
          password: data.password ?? "",
          snippets: data.snippets,
        });
        setCredsOpen(true);
      }
      router.refresh();
    } catch {
      setAddError("Network error while provisioning database");
    } finally {
      setAdding(false);
    }
  }

  const credsAbortRef = React.useRef<AbortController | null>(null);

  async function handleOpenCredentials(dbItem: ProjectDetailDb) {
    credsAbortRef.current?.abort();
    const controller = new AbortController();
    credsAbortRef.current = controller;

    setCredsOpen(true);
    setCredsLoading(true);
    setCredsData(null);
    try {
      const res = await fetch(
        `/api/projects/${project.id}/databases/${dbItem.id}/credentials`,
        { signal: controller.signal }
      );
      const data = (await res.json().catch(() => ({}))) as {
        databaseName?: string;
        username?: string;
        password?: string;
        snippets?: ConnectionSnippets;
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok || !data.snippets) {
        toast.error(data.error ?? "Failed to load credentials");
        setCredsOpen(false);
        return;
      }
      setCredsData({
        databaseName: data.databaseName ?? dbItem.databaseName,
        username: data.username ?? dbItem.username,
        password: data.password ?? "",
        snippets: data.snippets,
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
      toast.error("Network error revealing credentials");
      setCredsOpen(false);
    } finally {
      if (!controller.signal.aborted) {
        setCredsLoading(false);
      }
    }
  }

  function openResetPasswordDialog(dbItem: ProjectDetailDb) {
    setResetTarget(dbItem);
    setResetMode("auto");
    setCustomResetPassword("");
    setShowCustomResetPw(false);
    setResetError(null);
  }

  function generateStrongPassword() {
    const alphabet =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789_-";
    const bytes = new Uint8Array(24);
    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }

  async function handleResetPasswordSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetMode === "custom" && customResetPassword.trim().length < 8) {
      setResetError("Custom password must be at least 8 characters.");
      return;
    }

    const dbItem = resetTarget;
    setRotatingId(dbItem.id);
    setResetError(null);
    try {
      const res = await fetch(
        `/api/projects/${project.id}/databases/${dbItem.id}/rotate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            password:
              resetMode === "custom" ? customResetPassword.trim() : "",
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        databaseName?: string;
        username?: string;
        password?: string;
        snippets?: ConnectionSnippets;
        error?: string;
      };
      if (!res.ok || !data.snippets) {
        setResetError(data.error ?? "Password reset failed");
        return;
      }
      setResetTarget(null);
      toast.success(`Reset password for "${dbItem.username}"`);
      setCredsData({
        databaseName: data.databaseName ?? dbItem.databaseName,
        username: data.username ?? dbItem.username,
        password: data.password ?? "",
        snippets: data.snippets,
      });
      setCredsOpen(true);
    } catch {
      setResetError("Network error resetting password");
    } finally {
      setRotatingId(null);
    }
  }

  async function handleEditProjectSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          environment: editEnv,
          description: editDesc.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        project?: ProjectRow;
        error?: string;
      };
      if (!res.ok || !data.project) {
        setEditError(data.error ?? "Failed to update project");
        return;
      }
      setProject((prev) => ({
        ...prev,
        ...data.project!,
      }));
      setEditOpen(false);
      toast.success(`Updated project "${data.project.name}"`);
      router.refresh();
    } catch {
      setEditError("Network error updating project");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleRestoreSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!restoreTarget || !restoreFileText.trim()) return;
    setRestoring(true);
    try {
      const res = await fetch(`/api/servers/${restoreTarget.serverId}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          database:
            restoreTarget.engine === "sqlite"
              ? undefined
              : restoreTarget.databaseName,
          format: restoreFormat,
          content: restoreFileText,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        executedCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Restore failed");
        return;
      }
      toast.success(
        `Restored ${data.executedCount ?? 0} item(s)${
          data.failedCount ? ` (${data.failedCount} skipped)` : ""
        }`
      );
      setRestoreTarget(null);
      setRestoreFileText("");
    } catch {
      toast.error("Network error during restore");
    } finally {
      setRestoring(false);
    }
  }

  async function handleConfirmRemoveDb() {
    if (!removeTarget) return;
    const res = await fetch(
      `/api/projects/${project.id}/databases/${removeTarget.id}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmName: removeTarget.databaseName,
          dropRemote,
        }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to remove database");
    }
    setProject((prev) => ({
      ...prev,
      databases: prev.databases.filter((d) => d.id !== removeTarget.id),
    }));
    toast.success(
      dropRemote
        ? `Dropped "${removeTarget.databaseName}" and user "${removeTarget.username}"`
        : `Unlinked "${removeTarget.databaseName}"`
    );
    router.refresh();
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm" className="-ml-2 h-7 px-2">
              <Link href="/projects">
                <ArrowLeft className="size-3.5" />
                Projects
              </Link>
            </Button>
            <Badge variant="outline" className="capitalize text-[11px] font-normal">
              {project.environment}
            </Badge>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {project.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {project.description ||
              `Isolated databases, credentials, and backups for ${project.slug}.`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditName(project.name);
              setEditEnv(project.environment);
              setEditDesc(project.description ?? "");
              setEditError(null);
              setEditOpen(true);
            }}
          >
            <Pencil className="size-3.5" />
            Edit Project
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={availableServers.length === 0}
            onClick={() => {
              setAddError(null);
              setAddOpen(true);
            }}
          >
            <Plus className="size-4" />
            Add / Provision Database
          </Button>
        </div>
      </div>

      {project.databases.length === 0 ? (
        <Card className="border-dashed py-12">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border bg-muted/50">
              <DatabaseZap className="size-6 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold">
                No databases in this project
              </h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Provision an isolated database + least-privilege user on any
                shared Dokploy server, or attach an existing SQLite/Redis
                database.
              </p>
            </div>
            <div className="pt-2">
              {availableServers.length === 0 ? (
                <Button asChild>
                  <Link href="/servers">Register a Server First</Link>
                </Button>
              ) : (
                <Button type="button" onClick={() => setAddOpen(true)}>
                  <Plus className="size-4" />
                  Provision First Database
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {project.databases.map((dbItem) => {
            const canRotate =
              !dbItem.serverReadOnly &&
              ["postgres", "mariadb", "mysql", "mongodb"].includes(
                dbItem.engine
              );
            const dumpFormat =
              dbItem.engine === "mongodb" ? "json" : "sql";
            const dumpUrl = `/api/servers/${dbItem.serverId}/backup?${new URLSearchParams(
              {
                ...(dbItem.engine === "sqlite"
                  ? {}
                  : { database: dbItem.databaseName }),
                format: dumpFormat,
              }
            ).toString()}`;
            const studioUrl =
              dbItem.engine === "sqlite"
                ? `/servers/${dbItem.serverId}`
                : `/servers/${dbItem.serverId}?db=${encodeURIComponent(
                    dbItem.databaseName
                  )}`;

            return (
              <Card key={dbItem.id} className="flex flex-col justify-between gap-4 shadow-xs">
                <CardHeader className="space-y-2 pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <CardTitle className="flex items-center gap-2 text-base font-semibold">
                        <Database className="size-4 shrink-0 text-primary" />
                        <span className="truncate font-mono">
                          {dbItem.databaseName.split("/").pop()}
                        </span>
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Host server: <span className="text-foreground">{dbItem.serverName}</span>
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="font-mono text-[10px] uppercase">
                        {dbItem.engine}
                      </Badge>
                      {dbItem.serverReadOnly && (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                        >
                          <Lock className="size-2.5" />
                          RO
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3">
                    <div>
                      <span className="text-[11px] text-muted-foreground">
                        Scoped User
                      </span>
                      <p className="mt-0.5 truncate font-mono font-medium">
                        {dbItem.username}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground">
                        Credentials
                      </span>
                      <p className="mt-0.5 font-medium">
                        Encrypted in vault
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => void handleOpenCredentials(dbItem)}
                    >
                      <KeyRound className="size-3.5" />
                      Connect &amp; Snippets
                    </Button>
                    {canRotate && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={rotatingId === dbItem.id}
                        onClick={() => openResetPasswordDialog(dbItem)}
                      >
                        <RefreshCw
                          className={`size-3.5 ${
                            rotatingId === dbItem.id ? "animate-spin" : ""
                          }`}
                        />
                        Reset Password
                      </Button>
                    )}
                    {dbItem.engine !== "redis" && (
                      <>
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs"
                        >
                          <a href={dumpUrl} download>
                            <Download className="size-3.5" />
                            Backup (.{dumpFormat})
                          </a>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs"
                          disabled={dbItem.serverReadOnly}
                          onClick={() => {
                            setRestoreTarget(dbItem);
                            setRestoreFormat(dumpFormat);
                            setRestoreFileText("");
                          }}
                        >
                          <Upload className="size-3.5" />
                          Restore
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>

                <CardFooter className="flex items-center gap-2 border-t pt-4">
                  <Button asChild size="sm" className="flex-1">
                    <Link href={studioUrl}>
                      <span>Open Table Studio</span>
                      <ArrowUpRight className="size-4" />
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${dbItem.databaseName}`}
                    onClick={() => {
                      setDropRemote(
                        ["postgres", "mariadb", "mysql", "mongodb"].includes(
                          dbItem.engine
                        ) && !dbItem.serverReadOnly
                      );
                      setRemoveTarget(dbItem);
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {/* Provision / Attach DB Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Database to {project.name}</DialogTitle>
            <DialogDescription>
              Provision a brand-new isolated database &amp; scoped user on a
              shared server, or attach an existing database.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddDb} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="pdb-server">Target Server</Label>
              <Select
                value={selectedServerId}
                onValueChange={setSelectedServerId}
              >
                <SelectTrigger id="pdb-server" className="w-full">
                  <SelectValue placeholder="Choose server" />
                </SelectTrigger>
                <SelectContent>
                  {availableServers.map((srv) => (
                    <SelectItem key={srv.id} value={srv.id}>
                      {srv.name} ({srv.engine.toUpperCase()})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {serverSupportsProvision && (
              <div className="space-y-2">
                <Label>Mode</Label>
                <Select
                  value={mode}
                  onValueChange={(v) => setMode(v as "provision" | "attach")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="provision">
                      Provision new isolated DB + least-privilege user
                    </SelectItem>
                    <SelectItem value="attach">
                      Attach existing database only
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {selectedServer?.engine !== "sqlite" && (
              <div className="space-y-2">
                <Label htmlFor="pdb-name">
                  {selectedServer?.engine === "redis"
                    ? "Redis DB Index (0–15)"
                    : "Database Name"}
                </Label>
                <Input
                  id="pdb-name"
                  required
                  value={dbNameInput}
                  onChange={(e) => setDbNameInput(e.target.value)}
                  placeholder="billing_prod"
                  className="font-mono text-xs"
                />
              </div>
            )}

            {addError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {addError}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={adding}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={adding || !selectedServerId}>
                {adding ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Working...
                  </>
                ) : serverSupportsProvision && mode === "provision" ? (
                  "Provision Database"
                ) : (
                  "Attach Database"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Credentials & Snippets Dialog */}
      <Dialog open={credsOpen} onOpenChange={setCredsOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-primary" />
              Connection Credentials &amp; Snippets
            </DialogTitle>
            <DialogDescription>
              Copy directly into your Dokploy app environment variables. Access is
              recorded in the Audit Log.
            </DialogDescription>
          </DialogHeader>

          {credsLoading || !credsData ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>Decrypting credentials from vault...</span>
            </div>
          ) : (
            <Tabs defaultValue="env" className="space-y-3">
              <TabsList className="grid w-full grid-cols-4">
                <TabsTrigger value="env">.env</TabsTrigger>
                <TabsTrigger value="prisma">Prisma</TabsTrigger>
                <TabsTrigger value="drizzle">Drizzle</TabsTrigger>
                <TabsTrigger value="cli">CLI</TabsTrigger>
              </TabsList>
              <TabsContent value="env" className="space-y-3">
                <CopySnippetBox
                  label="Environment Variable"
                  value={credsData.snippets.envSnippet}
                />
                <CopySnippetBox
                  label="Raw Connection URL"
                  value={credsData.snippets.databaseUrl}
                />
                {credsData.password && (
                  <CopySnippetBox
                    label="User Password"
                    value={credsData.password}
                  />
                )}
              </TabsContent>
              <TabsContent value="prisma">
                <CopySnippetBox
                  label="schema.prisma"
                  value={credsData.snippets.prismaSnippet}
                />
              </TabsContent>
              <TabsContent value="drizzle">
                <CopySnippetBox
                  label="Drizzle ORM Setup"
                  value={credsData.snippets.drizzleSnippet}
                />
              </TabsContent>
              <TabsContent value="cli">
                <CopySnippetBox
                  label="Terminal Command"
                  value={credsData.snippets.cliCommand}
                />
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>

      {/* Local Backup Restore Dialog */}
      <Dialog
        open={restoreTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRestoreTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Restore Backup into {restoreTarget?.databaseName.split("/").pop()}
            </DialogTitle>
            <DialogDescription>
              Upload a local <code>.sql</code> or <code>.json</code> backup dump
              to restore tables and records into this database.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRestoreSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="restore-file">Backup File (.sql or .json)</Label>
              <Input
                id="restore-file"
                type="file"
                accept=".sql,.json,text/plain,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.name.toLowerCase().endsWith(".json")) {
                    setRestoreFormat("json");
                  } else {
                    setRestoreFormat("sql");
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    setRestoreFileText(String(reader.result ?? ""));
                  };
                  reader.readAsText(file);
                }}
              />
            </div>
            {restoreFileText && (
              <div className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
                Loaded {(restoreFileText.length / 1024).toFixed(1)} KB as{" "}
                <span className="font-mono uppercase text-foreground">
                  {restoreFormat}
                </span>
                .
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRestoreTarget(null)}
                disabled={restoring}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={restoring || !restoreFileText.trim()}
              >
                {restoring ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Restoring...
                  </>
                ) : (
                  <>
                    <Upload className="size-4" />
                    Restore Backup
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Database Password Dialog */}
      <Dialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-primary" />
              Reset Database Password
            </DialogTitle>
            <DialogDescription>
              Updates the live password for user{" "}
              <code className="font-mono text-foreground">
                {resetTarget?.username}
              </code>{" "}
              on{" "}
              <code className="font-mono text-foreground">
                {resetTarget?.databaseName}
              </code>{" "}
              and refreshes the encrypted Project Vault.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                Existing apps using the old{" "}
                <code className="font-mono">DATABASE_URL</code> will need the
                new credentials copied into Dokploy after resetting.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={resetMode === "auto" ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  setResetMode("auto");
                  setResetError(null);
                }}
              >
                <Sparkles className="size-3.5" />
                Auto-Generate
              </Button>
              <Button
                type="button"
                variant={resetMode === "custom" ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  setResetMode("custom");
                  setResetError(null);
                }}
              >
                <KeyRound className="size-3.5" />
                Custom Password
              </Button>
            </div>

            {resetMode === "custom" ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="proj-reset-pw">New Password</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      setCustomResetPassword(generateStrongPassword());
                      setShowCustomResetPw(true);
                    }}
                  >
                    <Sparkles className="size-3" />
                    Generate
                  </Button>
                </div>
                <div className="relative">
                  <Input
                    id="proj-reset-pw"
                    type={showCustomResetPw ? "text" : "password"}
                    required
                    minLength={8}
                    value={customResetPassword}
                    onChange={(e) => setCustomResetPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="pr-9 font-mono text-xs"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCustomResetPw((p) => !p)}
                    className="absolute top-2 right-2.5 text-muted-foreground hover:text-foreground"
                    aria-label={
                      showCustomResetPw ? "Hide password" : "Show password"
                    }
                  >
                    {showCustomResetPw ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                Generates a cryptographically random 24-character password and
                immediately shows updated <code>.env</code>, Prisma, Drizzle,
                and CLI snippets.
              </p>
            )}

            {resetError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {resetError}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetTarget(null)}
                disabled={rotatingId !== null}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={rotatingId !== null}>
                {rotatingId !== null ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Resetting...
                  </>
                ) : (
                  "Reset Password"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Project Settings Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Project Settings</DialogTitle>
            <DialogDescription>
              Update the display name, environment badge, or description for{" "}
              <code className="font-mono text-xs">{project.slug}</code>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditProjectSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-proj-name">Project Name</Label>
              <Input
                id="edit-proj-name"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-proj-env">Environment</Label>
              <Select
                value={editEnv}
                onValueChange={(v) =>
                  setEditEnv(v as ProjectRow["environment"])
                }
              >
                <SelectTrigger id="edit-proj-env" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="production">Production</SelectItem>
                  <SelectItem value="staging">Staging</SelectItem>
                  <SelectItem value="development">Development</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-proj-desc">Description</Label>
              <Textarea
                id="edit-proj-desc"
                rows={2}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Optional project notes"
              />
            </div>
            {editError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {editError}
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
                disabled={editSaving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={editSaving || !editName.trim()}
              >
                {editSaving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Changes"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmNameDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={dropRemote ? "Deprovision & Drop Database" : "Unlink Database"}
        description={
          <div className="space-y-2">
            <p>
              {dropRemote
                ? "This will permanently DROP the database and its scoped user on the remote server."
                : "This only removes the database link from this project without dropping remote data."}
            </p>
            {removeTarget &&
              ["postgres", "mariadb", "mysql", "mongodb"].includes(
                removeTarget.engine
              ) &&
              !removeTarget.serverReadOnly && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={dropRemote}
                    onChange={(e) => setDropRemote(e.target.checked)}
                    className="size-3.5 rounded border-input accent-destructive"
                  />
                  <span>Also drop remote database &amp; scoped user</span>
                </label>
              )}
          </div>
        }
        targetName={removeTarget?.databaseName ?? ""}
        targetLabel="database name"
        confirmLabel={dropRemote ? "Drop & Deprovision" : "Unlink Database"}
        onConfirm={handleConfirmRemoveDb}
      />
    </div>
  );
}
