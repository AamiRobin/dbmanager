"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowUpRight,
  CheckCircle2,
  Database,
  KeyRound,
  Loader2,
  Lock,
  MoreHorizontal,
  Network,
  Pencil,
  PlugZap,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import type { DbEngine, TestConnectionResult } from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

const DEFAULT_PORTS: Record<DbEngine, number | null> = {
  postgres: 5432,
  mariadb: 3306,
  mysql: 3306,
  mongodb: 27017,
  redis: 6379,
  sqlite: null,
};

const ENGINE_STYLE: Record<DbEngine, { label: string; dot: string; badge: string }> = {
  postgres: {
    label: "PostgreSQL",
    dot: "bg-blue-500",
    badge: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25",
  },
  mariadb: {
    label: "MariaDB",
    dot: "bg-amber-500",
    badge: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  },
  mysql: {
    label: "MySQL",
    dot: "bg-orange-500",
    badge: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25",
  },
  mongodb: {
    label: "MongoDB",
    dot: "bg-emerald-500",
    badge: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  },
  redis: {
    label: "Redis",
    dot: "bg-rose-500",
    badge: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
  },
  sqlite: {
    label: "SQLite / libSQL",
    dot: "bg-violet-500",
    badge: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25",
  },
};

const DOKPLOY_PRESETS: Array<{
  label: string;
  engine: DbEngine;
  host: string;
  port: number;
  username: string;
  databaseName: string;
}> = [
  {
    label: "Dokploy PostgreSQL",
    engine: "postgres",
    host: "shared-postgres-xxxx",
    port: 5432,
    username: "postgres",
    databaseName: "postgres",
  },
  {
    label: "Dokploy MariaDB",
    engine: "mariadb",
    host: "shared-mariadb-xxxx",
    port: 3306,
    username: "root",
    databaseName: "",
  },
  {
    label: "Dokploy MongoDB",
    engine: "mongodb",
    host: "shared-mongo-xxxx",
    port: 27017,
    username: "root",
    databaseName: "admin",
  },
  {
    label: "Dokploy Redis",
    engine: "redis",
    host: "shared-redis-xxxx",
    port: 6379,
    username: "",
    databaseName: "0",
  },
];

interface ServerFormState {
  name: string;
  engine: DbEngine;
  host: string;
  port: string;
  username: string;
  password: string;
  connectionUri: string;
  databaseName: string;
  sslEnabled: boolean;
  isInternalDokploy: boolean;
  readOnly: boolean;
}

function createInitialFormState(server?: PublicServer | null): ServerFormState {
  if (!server) {
    return {
      name: "",
      engine: "postgres",
      host: "",
      port: "5432",
      username: "",
      password: "",
      connectionUri: "",
      databaseName: "",
      sslEnabled: false,
      isInternalDokploy: true,
      readOnly: false,
    };
  }
  return {
    name: server.name,
    engine: server.engine,
    host: server.host ?? "",
    port: server.port !== null ? String(server.port) : "",
    username: server.username ?? "",
    password: "",
    connectionUri: "",
    databaseName: server.databaseName ?? "",
    sslEnabled: server.sslEnabled,
    isInternalDokploy: server.isInternalDokploy,
    readOnly: Boolean(server.readOnly),
  };
}

export function ServersManager({
  initialServers,
}: {
  initialServers: PublicServer[];
}) {
  const router = useRouter();
  const [servers, setServers] = React.useState<PublicServer[]>(initialServers);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [engineFilter, setEngineFilter] = React.useState<string>("all");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingServer, setEditingServer] =
    React.useState<PublicServer | null>(null);
  const [form, setForm] = React.useState<ServerFormState>(() =>
    createInitialFormState(null)
  );
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [testingModal, setTestingModal] = React.useState(false);
  const [modalTestResult, setModalTestResult] =
    React.useState<TestConnectionResult | null>(null);
  const [rowTestResults, setRowTestResults] = React.useState<
    Record<string, { loading: boolean; result?: TestConnectionResult }>
  >({});
  const [deleteTarget, setDeleteTarget] =
    React.useState<PublicServer | null>(null);

  function openAddDialog() {
    setEditingServer(null);
    setForm(createInitialFormState(null));
    setFormError(null);
    setModalTestResult(null);
    setDialogOpen(true);
  }

  function openEditDialog(server: PublicServer) {
    setEditingServer(server);
    setForm(createInitialFormState(server));
    setFormError(null);
    setModalTestResult(null);
    setDialogOpen(true);
  }

  function handleEngineChange(nextEngine: DbEngine) {
    setForm((prev) => {
      const prevDefault = DEFAULT_PORTS[prev.engine];
      const nextDefault = DEFAULT_PORTS[nextEngine];
      const shouldUpdatePort =
        !prev.port ||
        (prevDefault !== null && prev.port === String(prevDefault));
      return {
        ...prev,
        engine: nextEngine,
        port:
          nextEngine === "sqlite"
            ? ""
            : shouldUpdatePort && nextDefault !== null
            ? String(nextDefault)
            : prev.port,
      };
    });
  }

  function applyDokployPreset(preset: (typeof DOKPLOY_PRESETS)[number]) {
    setForm((prev) => ({
      ...prev,
      name: prev.name || preset.label,
      engine: preset.engine,
      host: preset.host,
      port: String(preset.port),
      username: preset.username,
      databaseName: preset.databaseName,
      isInternalDokploy: true,
    }));
  }

  function buildPayload(forTest = false) {
    const parsedPort =
      form.port.trim() !== "" ? Number(form.port.trim()) : null;

    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      engine: form.engine,
      host: form.host.trim() || null,
      port:
        parsedPort !== null && Number.isFinite(parsedPort) ? parsedPort : null,
      username: form.username.trim() || null,
      databaseName: form.databaseName.trim() || null,
      sslEnabled: form.sslEnabled,
      isInternalDokploy: form.isInternalDokploy,
      readOnly: form.readOnly,
    };

    if (form.password !== "") {
      payload.password = form.password;
    } else if (!editingServer) {
      payload.password = null;
    }

    if (form.connectionUri.trim() !== "") {
      payload.connectionUri = form.connectionUri.trim();
    } else if (!editingServer) {
      payload.connectionUri = null;
    }

    if (forTest && editingServer) {
      payload.serverId = editingServer.id;
    }

    return payload;
  }

  async function handleTestInModal() {
    setTestingModal(true);
    setModalTestResult(null);
    setFormError(null);

    try {
      const payload = buildPayload(true);
      const res = await fetch("/api/servers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as
        | TestConnectionResult
        | { error?: string };

      if (!res.ok && !("ok" in data)) {
        setModalTestResult({
          ok: false,
          latencyMs: 0,
          error:
            ("error" in data ? data.error : undefined) ??
            "Connection test failed",
        });
        return;
      }

      setModalTestResult(data as TestConnectionResult);
    } catch {
      setModalTestResult({
        ok: false,
        latencyMs: 0,
        error: "Network error while testing connection",
      });
    } finally {
      setTestingModal(false);
    }
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    try {
      const payload = buildPayload(false);
      const url = editingServer
        ? `/api/servers/${editingServer.id}`
        : "/api/servers";
      const method = editingServer ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        server?: PublicServer;
        error?: string;
      };

      if (!res.ok || !data.server) {
        setFormError(data.error ?? "Failed to save server connection");
        return;
      }

      const saved = data.server;
      setServers((prev) =>
        editingServer
          ? prev.map((s) => (s.id === saved.id ? saved : s))
          : [saved, ...prev]
      );
      setDialogOpen(false);
      toast.success(
        editingServer
          ? `Updated "${saved.name}"`
          : `Added "${saved.name}"`
      );
      window.dispatchEvent(new CustomEvent("dbm-servers-changed"));
      router.refresh();
    } catch {
      setFormError("Network error while saving server connection");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestRow(serverId: string) {
    setRowTestResults((prev) => ({
      ...prev,
      [serverId]: { loading: true },
    }));

    try {
      const res = await fetch(`/api/servers/${serverId}/test`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as
        | TestConnectionResult
        | { error?: string };

      const result: TestConnectionResult =
        "ok" in data
          ? data
          : {
              ok: false,
              latencyMs: 0,
              error: data.error ?? "Connection test failed",
            };

      setRowTestResults((prev) => ({
        ...prev,
        [serverId]: { loading: false, result },
      }));
      if (result.ok) {
        toast.success(`Connection OK (${result.latencyMs}ms)`);
      } else {
        toast.error(result.error ?? "Connection test failed");
      }
    } catch {
      setRowTestResults((prev) => ({
        ...prev,
        [serverId]: {
          loading: false,
          result: {
            ok: false,
            latencyMs: 0,
            error: "Network error",
          },
        },
      }));
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/servers/${deleteTarget.id}`, {
      method: "DELETE",
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to delete server");
    }
    setServers((prev) => prev.filter((s) => s.id !== deleteTarget.id));
    toast.success(`Removed "${deleteTarget.name}"`);
    window.dispatchEvent(new CustomEvent("dbm-servers-changed"));
    router.refresh();
  }

  const filteredServers = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return servers.filter((srv) => {
      if (engineFilter !== "all" && srv.engine !== engineFilter) return false;
      if (!q) return true;
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.engine.toLowerCase().includes(q) ||
        (srv.host ?? "").toLowerCase().includes(q) ||
        (srv.databaseName ?? "").toLowerCase().includes(q)
      );
    });
  }, [engineFilter, searchQuery, servers]);

  const dokployCount = servers.filter((s) => s.isInternalDokploy).length;
  const encryptedCount = servers.filter(
    (s) => s.hasPassword || s.hasConnectionUri
  ).length;
  const isSqlite = form.engine === "sqlite";

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Server Connections
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage PostgreSQL, MariaDB/MySQL, MongoDB, Redis, and SQLite/libSQL
            servers. Credentials are encrypted at rest with AES-256-GCM.
          </p>
        </div>
        <Button type="button" size="sm" onClick={openAddDialog}>
          <Plus className="size-4" />
          Add Server
        </Button>
      </div>

      {servers.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card shadow-xs gap-2 py-5">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Saved Connections</CardDescription>
                <Server className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {servers.length}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              Available in workspace sidebar
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card shadow-xs gap-2 py-5">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Dokploy Internal</CardDescription>
                <Network className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {dokployCount}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              Zero public ports via dokploy-network
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card shadow-xs gap-2 py-5">
            <CardHeader className="pb-0">
              <div className="flex items-center justify-between">
                <CardDescription>Encrypted Secrets</CardDescription>
                <KeyRound className="size-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {encryptedCount}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-1 text-xs text-muted-foreground">
              Never returned decrypted to the browser
            </CardFooter>
          </Card>
        </div>
      )}

      {servers.length === 0 ? (
        <Card className="border-dashed py-12">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border bg-muted/50">
              <Database className="size-6 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold">No servers configured</h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Add a Dokploy internal hostname (e.g.{" "}
                <code className="font-mono text-xs text-foreground">
                  shared-postgres-xxxx:5432
                </code>
                ), a full connection URI, or a local/libSQL database.
              </p>
            </div>
            <div className="pt-2">
              <Button type="button" onClick={openAddDialog}>
                <Plus className="size-4" />
                Add Database Server
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0 shadow-xs">
          <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search connections..."
                className="h-9 pl-8 text-sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <Select value={engineFilter} onValueChange={setEngineFilter}>
                <SelectTrigger size="sm" className="w-[150px]">
                  <SelectValue placeholder="All Engines" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Engines</SelectItem>
                  <SelectItem value="postgres">PostgreSQL</SelectItem>
                  <SelectItem value="mariadb">MariaDB</SelectItem>
                  <SelectItem value="mysql">MySQL</SelectItem>
                  <SelectItem value="mongodb">MongoDB</SelectItem>
                  <SelectItem value="redis">Redis</SelectItem>
                  <SelectItem value="sqlite">SQLite / libSQL</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">Name</TableHead>
                  <TableHead>Engine</TableHead>
                  <TableHead>Endpoint / Target</TableHead>
                  <TableHead className="hidden xl:table-cell">Credentials</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredServers.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-sm text-muted-foreground"
                    >
                      No connections match your search.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredServers.map((server) => {
                    const rowTest = rowTestResults[server.id];
                    const style = ENGINE_STYLE[server.engine];
                    const endpointText = server.host
                      ? `${server.host}${server.port ? `:${server.port}` : ""}`
                      : server.hasConnectionUri
                      ? "Connection URI"
                      : server.databaseName || "—";
                    return (
                      <TableRow key={server.id}>
                        <TableCell className="pl-4 font-medium">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`size-2 shrink-0 rounded-full ${style.dot}`}
                              />
                              <Link
                                href={`/servers/${server.id}`}
                                className="max-w-[200px] truncate hover:underline"
                              >
                                {server.name}
                              </Link>
                            </div>
                            {(server.isInternalDokploy ||
                              server.sslEnabled ||
                              server.readOnly) && (
                              <div className="flex flex-wrap gap-1 pl-4">
                                {server.isInternalDokploy && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4 px-1.5 text-[10px] font-normal"
                                  >
                                    <Network className="size-2.5" />
                                    Dokploy
                                  </Badge>
                                )}
                                {server.sslEnabled && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 px-1.5 text-[10px] font-normal"
                                  >
                                    <ShieldCheck className="size-2.5" />
                                    TLS
                                  </Badge>
                                )}
                                {server.readOnly && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-normal text-amber-700 dark:text-amber-300"
                                  >
                                    <Lock className="size-2.5" />
                                    Read-Only
                                  </Badge>
                                )}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={`text-[11px] font-normal ${style.badge}`}
                          >
                            {style.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <div
                            className="max-w-[200px] truncate text-muted-foreground"
                            title={endpointText}
                          >
                            {endpointText}
                          </div>
                          {server.databaseName && server.host && (
                            <div className="text-[11px] text-muted-foreground/80">
                              db: {server.databaseName}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="hidden xl:table-cell text-xs text-muted-foreground">
                          <div>{server.username || "—"}</div>
                          <div className="flex gap-1.5 pt-0.5">
                            {server.hasPassword && (
                              <Badge
                                variant="secondary"
                                className="h-4 px-1.5 text-[10px] font-normal"
                              >
                                Password
                              </Badge>
                            )}
                            {server.hasConnectionUri && (
                              <Badge
                                variant="secondary"
                                className="h-4 px-1.5 text-[10px] font-normal"
                              >
                                URI
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {rowTest?.loading ? (
                            <Badge variant="outline" className="font-normal">
                              <Loader2 className="size-3 animate-spin" />
                              Testing...
                            </Badge>
                          ) : rowTest?.result ? (
                            rowTest.result.ok ? (
                              <Badge
                                variant="outline"
                                className="border-emerald-500/30 bg-emerald-500/10 font-normal text-emerald-700 dark:text-emerald-300"
                              >
                                <CheckCircle2 className="size-3" />
                                OK ({rowTest.result.latencyMs}ms)
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="border-destructive/40 bg-destructive/10 font-normal text-destructive"
                                title={rowTest.result.error}
                              >
                                <XCircle className="size-3" />
                                Failed
                              </Badge>
                            )
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Not tested
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleTestRow(server.id)}
                              disabled={rowTest?.loading}
                            >
                              <PlugZap className="size-3.5" />
                              Test
                            </Button>
                            <Button asChild variant="secondary" size="sm">
                              <Link href={`/servers/${server.id}`}>
                                Open
                                <ArrowUpRight className="size-3.5" />
                              </Link>
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Actions for ${server.name}`}
                                >
                                  <MoreHorizontal className="size-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={() => openEditDialog(server)}
                                >
                                  <Pencil className="size-4" />
                                  Edit Connection &amp; Password
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => void handleTestRow(server.id)}
                                >
                                  <PlugZap className="size-4" />
                                  Test Connection
                                </DropdownMenuItem>
                                <DropdownMenuItem asChild>
                                  <Link href={`/servers/${server.id}`}>
                                    <ArrowUpRight className="size-4" />
                                    Open Workspace
                                  </Link>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() => setDeleteTarget(server)}
                                  className="text-destructive focus:text-destructive"
                                >
                                  <Trash2 className="size-4" />
                                  Delete Server
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-2xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {editingServer ? "Edit Server Connection" : "Add Database Server"}
            </DialogTitle>
            <DialogDescription>
              Configure a host/port connection or full URI. On Dokploy, use the
              internal service hostname on{" "}
              <code className="font-mono text-xs">dokploy-network</code>.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={handleSave}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
          >
            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto pr-1">
              {!editingServer && (
                <div className="space-y-1.5 rounded-lg border bg-muted/30 p-2.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Dokploy Internal Quick Presets
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {DOKPLOY_PRESETS.map((preset) => (
                      <Button
                        key={preset.label}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 bg-background text-xs"
                        onClick={() => applyDokployPreset(preset)}
                      >
                        <Network className="size-3" />
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="srv-name">Display Name</Label>
                <Input
                  id="srv-name"
                  required
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="Shared Postgres"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="srv-engine">Engine</Label>
                <Select
                  value={form.engine}
                  onValueChange={(val) =>
                    handleEngineChange(val as DbEngine)
                  }
                >
                  <SelectTrigger id="srv-engine" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="postgres">PostgreSQL</SelectItem>
                    <SelectItem value="mariadb">MariaDB</SelectItem>
                    <SelectItem value="mysql">MySQL</SelectItem>
                    <SelectItem value="mongodb">MongoDB</SelectItem>
                    <SelectItem value="redis">Redis</SelectItem>
                    <SelectItem value="sqlite">SQLite / libSQL</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {!isSqlite && (
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="srv-host">Host</Label>
                  <Input
                    id="srv-host"
                    value={form.host}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, host: e.target.value }))
                    }
                    placeholder="shared-postgres-xxxx or localhost"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="srv-port">Port</Label>
                  <Input
                    id="srv-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={form.port}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, port: e.target.value }))
                    }
                    placeholder={
                      DEFAULT_PORTS[form.engine]
                        ? String(DEFAULT_PORTS[form.engine])
                        : ""
                    }
                  />
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {!isSqlite && (
                <div className="space-y-2">
                  <Label htmlFor="srv-username">Username</Label>
                  <Input
                    id="srv-username"
                    value={form.username}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, username: e.target.value }))
                    }
                    placeholder={
                      form.engine === "postgres"
                        ? "postgres"
                        : form.engine === "redis"
                        ? "default (optional)"
                        : "root"
                    }
                  />
                </div>
              )}

              <div className={`space-y-2 ${isSqlite ? "sm:col-span-2" : ""}`}>
                <Label htmlFor="srv-password">
                  {isSqlite ? "libSQL Auth Token (optional)" : "Password"}
                </Label>
                <Input
                  id="srv-password"
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, password: e.target.value }))
                  }
                  placeholder={
                    editingServer?.hasPassword
                      ? "•••••••• (leave blank to keep existing)"
                      : "Enter password"
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="srv-db">
                {isSqlite
                  ? "SQLite File Path or :memory:"
                  : form.engine === "redis"
                  ? "Default DB Index (0–15)"
                  : "Default Database Name"}
              </Label>
              <Input
                id="srv-db"
                value={form.databaseName}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    databaseName: e.target.value,
                  }))
                }
                placeholder={
                  isSqlite
                    ? "/app/data/example.db or :memory:"
                    : form.engine === "redis"
                    ? "0"
                    : form.engine === "postgres"
                    ? "postgres"
                    : "optional"
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="srv-uri">
                Full Connection URI (optional — overrides host/port)
              </Label>
              <Input
                id="srv-uri"
                type="password"
                autoComplete="off"
                value={form.connectionUri}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    connectionUri: e.target.value,
                  }))
                }
                placeholder={
                  editingServer?.hasConnectionUri
                    ? "•••••••• (leave blank to keep existing URI)"
                    : isSqlite
                    ? "libsql://your-db.turso.io"
                    : `${
                        form.engine === "postgres"
                          ? "postgresql"
                          : form.engine === "mariadb"
                          ? "mysql"
                          : form.engine
                      }://user:pass@host:port/db`
                }
              />
            </div>

            <div className="flex flex-wrap gap-6 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.isInternalDokploy}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      isInternalDokploy: e.target.checked,
                    }))
                  }
                  className="size-4 rounded border-input accent-primary"
                />
                <span>Dokploy Internal Network</span>
              </label>

              {!isSqlite && (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.sslEnabled}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sslEnabled: e.target.checked,
                      }))
                    }
                    className="size-4 rounded border-input accent-primary"
                  />
                  <span>Enable TLS / SSL</span>
                </label>
              )}

              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.readOnly}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      readOnly: e.target.checked,
                    }))
                  }
                  className="size-4 rounded border-input accent-primary"
                />
                <span className="flex items-center gap-1">
                  <Lock className="size-3.5 text-amber-500" />
                  Read-Only Safe Mode
                </span>
              </label>
            </div>

            {modalTestResult && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                  modalTestResult.ok
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }`}
              >
                {modalTestResult.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0" />
                )}
                <div className="space-y-0.5">
                  <p className="font-medium">
                    {modalTestResult.ok
                      ? `Connected in ${modalTestResult.latencyMs}ms`
                      : "Connection test failed"}
                  </p>
                  {modalTestResult.version && (
                    <p className="font-mono text-[11px] opacity-90">
                      {modalTestResult.version}
                    </p>
                  )}
                  {modalTestResult.error && (
                    <p className="text-[11px]">{modalTestResult.error}</p>
                  )}
                </div>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {formError}
              </div>
            )}
            </div>

            <DialogFooter className="shrink-0 gap-2 border-t pt-3 sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleTestInModal()}
                disabled={testingModal || saving}
              >
                {testingModal ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Testing...
                  </>
                ) : (
                  <>
                    <PlugZap className="size-4" />
                    Test Connection
                  </>
                )}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDialogOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Saving...
                    </>
                  ) : editingServer ? (
                    "Save Changes"
                  ) : (
                    "Add Server"
                  )}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmNameDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Server Connection"
        description="This removes the saved server connection, query history, and server-scoped snippets from DB Manager. It does NOT drop any remote databases."
        targetName={deleteTarget?.name ?? ""}
        targetLabel="server name"
        confirmLabel="Delete Server"
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
