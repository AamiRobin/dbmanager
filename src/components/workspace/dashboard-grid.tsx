"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Database,
  DatabaseZap,
  Layers,
  Loader2,
  Lock,
  Network,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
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
import { Input } from "@/components/ui/input";
import { ProvisionDialog } from "@/components/workspace/provision-dialog";
import type {
  AdapterCapabilities,
  DatabaseInfo,
  DbEngine,
  TestConnectionResult,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

export interface DashboardServerItem {
  server: PublicServer;
  capabilities: AdapterCapabilities;
}

interface ProbeState {
  status: "idle" | "checking" | "online" | "offline";
  latencyMs?: number;
  version?: string;
  error?: string;
  databaseCount?: number;
  databaseError?: string;
}

const ENGINE_META: Record<
  DbEngine,
  { label: string; dotClass: string; badgeClass: string }
> = {
  postgres: {
    label: "PostgreSQL",
    dotClass: "bg-blue-500",
    badgeClass:
      "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25",
  },
  mariadb: {
    label: "MariaDB",
    dotClass: "bg-amber-500",
    badgeClass:
      "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  },
  mysql: {
    label: "MySQL",
    dotClass: "bg-orange-500",
    badgeClass:
      "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25",
  },
  mongodb: {
    label: "MongoDB",
    dotClass: "bg-emerald-500",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  },
  redis: {
    label: "Redis",
    dotClass: "bg-rose-500",
    badgeClass:
      "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
  },
  sqlite: {
    label: "SQLite / libSQL",
    dotClass: "bg-violet-500",
    badgeClass:
      "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25",
  },
};

function formatEndpointSummary(server: PublicServer): string {
  if (server.host) {
    return server.port ? `${server.host}:${server.port}` : server.host;
  }
  if (server.hasConnectionUri) {
    return server.engine === "sqlite"
      ? "Remote libSQL / File URI configured"
      : "Connection URI configured";
  }
  if (server.databaseName) {
    return server.databaseName;
  }
  return "Configured connection";
}

export function DashboardGrid({
  initialServers,
}: {
  initialServers: DashboardServerItem[];
}) {
  const [probes, setProbes] = React.useState<Record<string, ProbeState>>(() =>
    Object.fromEntries(
      initialServers.map((item) => [
        item.server.id,
        { status: "checking" as const },
      ])
    )
  );
  const [provisionTarget, setProvisionTarget] =
    React.useState<PublicServer | null>(null);
  const [refreshingAll, setRefreshingAll] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [engineFilter, setEngineFilter] = React.useState<DbEngine | "all">("all");

  const probeServer = React.useCallback(
    async (item: DashboardServerItem) => {
      const { server, capabilities } = item;
      setProbes((prev) => ({
        ...prev,
        [server.id]: { ...prev[server.id], status: "checking" },
      }));

      try {
        const testRes = await fetch(`/api/servers/${server.id}/test`, {
          method: "POST",
        });
        const testData = (await testRes.json().catch(() => ({}))) as
          | TestConnectionResult
          | { error?: string };

        const isOk = testRes.ok && "ok" in testData && Boolean(testData.ok);

        if (!isOk) {
          setProbes((prev) => ({
            ...prev,
            [server.id]: {
              status: "offline",
              latencyMs:
                "latencyMs" in testData ? testData.latencyMs : undefined,
              error:
                ("error" in testData ? testData.error : undefined) ??
                "Connection check failed",
            },
          }));
          return;
        }

        let databaseCount: number | undefined;
        let databaseError: string | undefined;

        if (capabilities.supportsDatabases) {
          try {
            const dbRes = await fetch(`/api/servers/${server.id}/databases`);
            const dbData = (await dbRes.json().catch(() => ({}))) as {
              databases?: DatabaseInfo[];
              error?: string;
            };
            if (dbRes.ok && Array.isArray(dbData.databases)) {
              databaseCount = dbData.databases.length;
            } else {
              databaseError = dbData.error;
            }
          } catch {
            databaseError = "Failed to count databases";
          }
        }

        setProbes((prev) => ({
          ...prev,
          [server.id]: {
            status: "online",
            latencyMs: (testData as TestConnectionResult).latencyMs,
            version: (testData as TestConnectionResult).version,
            databaseCount,
            databaseError,
          },
        }));
      } catch {
        setProbes((prev) => ({
          ...prev,
          [server.id]: {
            status: "offline",
            error: "Network error probing server",
          },
        }));
      }
    },
    []
  );

  const probeAll = React.useCallback(async () => {
    setRefreshingAll(true);
    try {
      await Promise.all(initialServers.map((item) => probeServer(item)));
    } finally {
      setRefreshingAll(false);
    }
  }, [initialServers, probeServer]);

  React.useEffect(() => {
    if (initialServers.length === 0) return;
    const timer = window.setTimeout(() => {
      void probeAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialServers.length, probeAll]);

  const onlineCount = initialServers.filter(
    (item) => probes[item.server.id]?.status === "online"
  ).length;
  const checkingCount = initialServers.filter(
    (item) => probes[item.server.id]?.status === "checking"
  ).length;
  const provisionableCount = initialServers.filter(
    (item) => item.capabilities.supportsProvisioning
  ).length;
  const uniqueEngines = React.useMemo(
    () => Array.from(new Set(initialServers.map((i) => i.server.engine))),
    [initialServers]
  );
  const totalDatabasesCount = initialServers.reduce((acc, item) => {
    const count = probes[item.server.id]?.databaseCount;
    if (typeof count === "number") return acc + count;
    if (!item.capabilities.supportsDatabases && probes[item.server.id]?.status === "online") {
      return acc + 1;
    }
    return acc;
  }, 0);

  const filteredServers = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialServers.filter(({ server }) => {
      if (engineFilter !== "all" && server.engine !== engineFilter) {
        return false;
      }
      if (!q) return true;
      return (
        server.name.toLowerCase().includes(q) ||
        server.engine.toLowerCase().includes(q) ||
        (server.host ?? "").toLowerCase().includes(q) ||
        (server.databaseName ?? "").toLowerCase().includes(q)
      );
    });
  }, [engineFilter, initialServers, searchQuery]);

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Monitor database clusters across{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              dokploy-network
            </code>{" "}
            and provision isolated per-project databases.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {initialServers.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void probeAll()}
              disabled={refreshingAll}
            >
              <RefreshCw
                className={`size-4 ${refreshingAll ? "animate-spin" : ""}`}
              />
              Refresh Status
            </Button>
          )}
          <Button asChild size="sm">
            <Link href="/servers">
              <Plus className="size-4" />
              Manage Servers
            </Link>
          </Button>
        </div>
      </div>

      {initialServers.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-3 py-5 shadow-xs">
            <CardHeader className="gap-2 pb-0">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="truncate whitespace-nowrap">
                  Total Servers
                </CardDescription>
                <Badge
                  variant="outline"
                  className="shrink-0 gap-1 text-[11px] font-normal"
                >
                  <Server className="size-3" />
                  {uniqueEngines.length} engine
                  {uniqueEngines.length === 1 ? "" : "s"}
                </Badge>
              </div>
              <CardTitle className="text-3xl font-semibold tabular-nums">
                {initialServers.length}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-0 text-xs text-muted-foreground">
              Registered in encrypted SQLite vault
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-3 py-5 shadow-xs">
            <CardHeader className="gap-2 pb-0">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="truncate whitespace-nowrap">
                  Healthy
                </CardDescription>
                <Badge
                  variant="outline"
                  className={
                    checkingCount > 0
                      ? "shrink-0 gap-1 text-[11px] font-normal"
                      : onlineCount === initialServers.length
                      ? "shrink-0 gap-1 border-emerald-500/30 bg-emerald-500/10 text-[11px] font-normal text-emerald-700 dark:text-emerald-300"
                      : "shrink-0 gap-1 border-amber-500/30 bg-amber-500/10 text-[11px] font-normal text-amber-700 dark:text-amber-300"
                  }
                >
                  <Activity className="size-3" />
                  {checkingCount > 0
                    ? "Probing"
                    : onlineCount === initialServers.length
                    ? "All Online"
                    : "Attention"}
                </Badge>
              </div>
              <CardTitle className="text-3xl font-semibold tabular-nums">
                {onlineCount}
                <span className="text-lg font-normal text-muted-foreground">
                  {" "}
                  / {initialServers.length}
                </span>
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-0 text-xs text-muted-foreground">
              Live connection & latency checks
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-3 py-5 shadow-xs">
            <CardHeader className="gap-2 pb-0">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="truncate whitespace-nowrap">
                  Databases
                </CardDescription>
                <Badge
                  variant="outline"
                  className="shrink-0 gap-1 text-[11px] font-normal"
                >
                  <Layers className="size-3" />
                  Active
                </Badge>
              </div>
              <CardTitle className="text-3xl font-semibold tabular-nums">
                {totalDatabasesCount}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-0 text-xs text-muted-foreground">
              Counted across reachable servers
            </CardFooter>
          </Card>

          <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-3 py-5 shadow-xs">
            <CardHeader className="gap-2 pb-0">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="truncate whitespace-nowrap">
                  Provisionable
                </CardDescription>
                <Badge
                  variant="outline"
                  className="shrink-0 gap-1 text-[11px] font-normal"
                >
                  <DatabaseZap className="size-3" />
                  1-Click
                </Badge>
              </div>
              <CardTitle className="text-3xl font-semibold tabular-nums">
                {provisionableCount}
              </CardTitle>
            </CardHeader>
            <CardFooter className="pt-0 text-xs text-muted-foreground">
              Isolated DB + least-privilege user
            </CardFooter>
          </Card>
        </div>
      )}

      {initialServers.length === 0 ? (
        <Card className="border-dashed py-12">
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl border bg-muted/50">
              <Database className="size-6 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold">
                No database servers registered yet
              </h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Connect your Dokploy internal services (like{" "}
                <code className="font-mono text-xs text-foreground">
                  shared-postgres-xxxx:5432
                </code>
                ) or any PostgreSQL, MariaDB/MySQL, MongoDB, Redis, or
                SQLite/libSQL instance.
              </p>
            </div>
            <div className="pt-2">
              <Button asChild>
                <Link href="/servers">
                  <Plus className="size-4" />
                  Add Your First Server
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter servers by name or host..."
                className="h-9 pl-8 text-sm"
              />
            </div>

            {uniqueEngines.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={engineFilter === "all" ? "secondary" : "ghost"}
                  className="h-8 text-xs"
                  onClick={() => setEngineFilter("all")}
                >
                  All ({initialServers.length})
                </Button>
                {uniqueEngines.map((eng) => (
                  <Button
                    key={eng}
                    type="button"
                    size="sm"
                    variant={engineFilter === eng ? "secondary" : "ghost"}
                    className="h-8 text-xs"
                    onClick={() => setEngineFilter(eng)}
                  >
                    <span
                      className={`size-2 rounded-full ${ENGINE_META[eng].dotClass}`}
                    />
                    {ENGINE_META[eng].label}
                  </Button>
                ))}
              </div>
            )}
          </div>

          {filteredServers.length === 0 ? (
            <Card className="border-dashed py-8 text-center">
              <CardContent className="space-y-2 text-sm text-muted-foreground">
                <p>No servers match your current filter.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchQuery("");
                    setEngineFilter("all");
                  }}
                >
                  Reset Filters
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredServers.map((item) => {
                const { server, capabilities } = item;
                const probe = probes[server.id] ?? { status: "idle" };
                const meta = ENGINE_META[server.engine];

                return (
                  <Card
                    key={server.id}
                    className="flex min-w-0 flex-col justify-between gap-4 overflow-hidden shadow-xs transition-colors hover:border-foreground/20"
                  >
                    <CardHeader className="min-w-0 space-y-3 pb-0">
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`size-2.5 shrink-0 rounded-full ${meta.dotClass}`}
                            />
                            <CardTitle className="truncate text-base font-semibold">
                              {server.name}
                            </CardTitle>
                          </div>
                          <p
                            className="truncate font-mono text-xs text-muted-foreground"
                            title={formatEndpointSummary(server)}
                          >
                            {formatEndpointSummary(server)}
                          </p>
                        </div>

                        <Badge
                          variant="outline"
                          className={`shrink-0 text-[11px] font-normal ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {probe.status === "checking" && (
                          <Badge variant="outline" className="text-[11px] font-normal">
                            <Loader2 className="size-3 animate-spin" />
                            Checking...
                          </Badge>
                        )}
                        {probe.status === "online" && (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/30 bg-emerald-500/10 text-[11px] font-normal text-emerald-700 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="size-3" />
                            Connected
                            {probe.latencyMs !== undefined &&
                              ` · ${probe.latencyMs}ms`}
                          </Badge>
                        )}
                        {probe.status === "offline" && (
                          <Badge
                            variant="outline"
                            className="border-destructive/40 bg-destructive/10 text-[11px] font-normal text-destructive"
                          >
                            <XCircle className="size-3" />
                            Offline
                          </Badge>
                        )}
                        {server.isInternalDokploy && (
                          <Badge
                            variant="secondary"
                            className="text-[11px] font-normal"
                          >
                            <Network className="size-3" />
                            Dokploy Internal
                          </Badge>
                        )}
                        {server.sslEnabled && (
                          <Badge
                            variant="outline"
                            className="text-[11px] font-normal"
                          >
                            <ShieldCheck className="size-3" />
                            TLS/SSL
                          </Badge>
                        )}
                        {server.readOnly && (
                          <Badge
                            variant="outline"
                            className="border-amber-500/40 bg-amber-500/10 text-[11px] font-normal text-amber-700 dark:text-amber-300"
                          >
                            <Lock className="size-3" />
                            Read-Only
                          </Badge>
                        )}
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-2.5 text-xs">
                      <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/35 p-3">
                        <div className="space-y-0.5">
                          <span className="text-[11px] text-muted-foreground">
                            Databases
                          </span>
                          <p className="font-medium tabular-nums">
                            {!capabilities.supportsDatabases
                              ? "Single file / remote"
                              : probe.databaseCount !== undefined
                              ? capabilities.supportsKeyValue
                                ? `${probe.databaseCount} DBs (0–15)`
                                : `${probe.databaseCount} database${
                                    probe.databaseCount === 1 ? "" : "s"
                                  }`
                              : probe.status === "checking"
                              ? "Loading..."
                              : "—"}
                          </p>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-[11px] text-muted-foreground">
                            Version
                          </span>
                          <p
                            className="truncate font-mono font-medium"
                            title={probe.version ?? ""}
                          >
                            {probe.version
                              ? probe.version.split(" ").slice(0, 2).join(" ")
                              : "—"}
                          </p>
                        </div>
                      </div>

                      {probe.status === "offline" && probe.error && (
                        <p
                          className="line-clamp-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11px] text-destructive"
                          title={probe.error}
                        >
                          {probe.error}
                        </p>
                      )}
                    </CardContent>

                    <CardFooter className="flex flex-wrap items-center gap-2 border-t pt-4">
                      {capabilities.supportsProvisioning && !server.readOnly && (
                        <Button
                          type="button"
                          size="sm"
                          className="min-w-[160px] flex-1"
                          onClick={() => setProvisionTarget(server)}
                        >
                          <DatabaseZap className="size-4" />
                          Provision Project DB
                        </Button>
                      )}
                      <Button
                        asChild
                        variant={
                          capabilities.supportsProvisioning && !server.readOnly
                            ? "outline"
                            : "default"
                        }
                        size="sm"
                        className="min-w-[140px] flex-1"
                      >
                        <Link href={`/servers/${server.id}`}>
                          <span>Open Workspace</span>
                          <ArrowUpRight className="size-4" />
                        </Link>
                      </Button>
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      <ProvisionDialog
        server={provisionTarget}
        open={provisionTarget !== null}
        onOpenChange={(open) => {
          if (!open) setProvisionTarget(null);
        }}
        onProvisioned={() => {
          if (provisionTarget) {
            const match = initialServers.find(
              (item) => item.server.id === provisionTarget.id
            );
            if (match) {
              void probeServer(match);
            }
          }
        }}
      />
    </div>
  );
}
