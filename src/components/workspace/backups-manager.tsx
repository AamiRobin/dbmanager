"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  Cloud,
  Download,
  HardDrive,
  Loader2,
  Play,
  Plus,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  BackupRunRow,
  BackupScheduleRow,
  PublicBackupDestination,
  PublicServer,
} from "@/lib/db/schema";

export interface EnrichedSchedule extends BackupScheduleRow {
  serverName: string;
  destinationName: string;
}

export interface EnrichedRun extends BackupRunRow {
  serverName: string;
  destinationName: string;
}

const CRON_PRESETS = [
  { label: "Daily at 02:00 UTC", value: "0 2 * * *" },
  { label: "Every 6 hours", value: "0 */6 * * *" },
  { label: "Hourly", value: "0 * * * *" },
  { label: "Weekly (Sunday 03:00)", value: "0 3 * * 0" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupsManager({
  initialDestinations,
  initialSchedules,
  initialRuns,
  servers,
}: {
  initialDestinations: PublicBackupDestination[];
  initialSchedules: EnrichedSchedule[];
  initialRuns: EnrichedRun[];
  servers: PublicServer[];
}) {
  const [destinations, setDestinations] =
    React.useState<PublicBackupDestination[]>(initialDestinations);
  const [schedules, setSchedules] =
    React.useState<EnrichedSchedule[]>(initialSchedules);
  const [runs, setRuns] = React.useState<EnrichedRun[]>(initialRuns);
  const [runningId, setRunningId] = React.useState<string | null>(null);

  const backupableServers = React.useMemo(
    () => servers.filter((s) => s.engine !== "redis"),
    [servers]
  );

  // Instant snapshot dialog
  const [snapOpen, setSnapOpen] = React.useState(false);
  const [snapServerId, setSnapServerId] = React.useState(
    backupableServers[0]?.id ?? ""
  );
  const [snapDbName, setSnapDbName] = React.useState(
    backupableServers[0]?.databaseName ?? "default"
  );
  const [snapDestId, setSnapDestId] = React.useState(
    initialDestinations[0]?.id ?? ""
  );
  const [snapFormat, setSnapFormat] = React.useState<"sql" | "json">(
    backupableServers[0]?.engine === "mongodb" ? "json" : "sql"
  );
  const [snapRunning, setSnapRunning] = React.useState(false);

  // New schedule dialog
  const [schedOpen, setSchedOpen] = React.useState(false);
  const [schedServerId, setSchedServerId] = React.useState(
    backupableServers[0]?.id ?? ""
  );
  const [schedDbName, setSchedDbName] = React.useState(
    backupableServers[0]?.databaseName ?? "default"
  );
  const [schedDestId, setSchedDestId] = React.useState(
    initialDestinations[0]?.id ?? ""
  );
  const [schedCron, setSchedCron] = React.useState("0 2 * * *");
  const [schedFormat, setSchedFormat] = React.useState<"sql" | "json">(
    backupableServers[0]?.engine === "mongodb" ? "json" : "sql"
  );
  const [schedRetention, setSchedRetention] = React.useState("7");
  const [schedSaving, setSchedSaving] = React.useState(false);

  // New S3/R2 destination dialog
  const [destOpen, setDestOpen] = React.useState(false);
  const [destName, setDestName] = React.useState("");
  const [destBucket, setDestBucket] = React.useState("");
  const [destRegion, setDestRegion] = React.useState("auto");
  const [destEndpoint, setDestEndpoint] = React.useState("");
  const [destPrefix, setDestPrefix] = React.useState("dbmanager-backups");
  const [destAccessKey, setDestAccessKey] = React.useState("");
  const [destSecretKey, setDestSecretKey] = React.useState("");
  const [destSaving, setDestSaving] = React.useState(false);

  async function refreshAll() {
    try {
      const [destRes, schedRes] = await Promise.all([
        fetch("/api/backups/destinations"),
        fetch("/api/backups/schedules"),
      ]);
      if (destRes.ok) {
        const d = (await destRes.json().catch(() => ({}))) as {
          destinations?: PublicBackupDestination[];
        };
        if (Array.isArray(d.destinations)) setDestinations(d.destinations);
      }
      if (schedRes.ok) {
        const s = (await schedRes.json().catch(() => ({}))) as {
          schedules?: EnrichedSchedule[];
          runs?: EnrichedRun[];
        };
        if (Array.isArray(s.schedules)) setSchedules(s.schedules);
        if (Array.isArray(s.runs)) setRuns(s.runs);
      }
    } catch {
      toast.error("Failed to refresh backup metadata");
    }
  }

  async function handleRunSnapshot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!snapServerId) return;
    setSnapRunning(true);
    try {
      const res = await fetch("/api/backups/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: snapServerId,
          databaseName: snapDbName.trim() || "default",
          destinationId: snapDestId || undefined,
          format: snapFormat,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        run?: BackupRunRow;
        error?: string;
      };
      if (!res.ok || data.run?.status !== "success") {
        toast.error(
          data.run?.errorMessage ?? data.error ?? "Backup snapshot failed"
        );
      } else {
        toast.success(`Saved backup "${data.run.fileName}"`);
        setSnapOpen(false);
      }
      await refreshAll();
    } finally {
      setSnapRunning(false);
    }
  }

  async function handleRunScheduleNow(scheduleId: string) {
    setRunningId(scheduleId);
    try {
      const res = await fetch("/api/backups/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        run?: BackupRunRow;
        error?: string;
      };
      if (!res.ok || data.run?.status !== "success") {
        toast.error(
          data.run?.errorMessage ?? data.error ?? "Scheduled backup run failed"
        );
      } else {
        toast.success(`Backup completed: ${data.run.fileName}`);
      }
      await refreshAll();
    } finally {
      setRunningId(null);
    }
  }

  async function handleCreateSchedule(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSchedSaving(true);
    try {
      const res = await fetch("/api/backups/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: schedServerId,
          databaseName: schedDbName.trim() || "default",
          destinationId: schedDestId,
          cronExpression: schedCron.trim(),
          format: schedFormat,
          retentionCount: Number(schedRetention) || 7,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to save schedule");
        return;
      }
      toast.success("Backup schedule created");
      setSchedOpen(false);
      await refreshAll();
    } finally {
      setSchedSaving(false);
    }
  }

  async function handleDeleteSchedule(id: string) {
    try {
      const res = await fetch(`/api/backups/schedules?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to remove schedule");
        return;
      }
      toast.success("Schedule removed");
      await refreshAll();
    } catch {
      toast.error("Network error removing schedule");
    }
  }

  async function handleCreateDestination(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDestSaving(true);
    try {
      const res = await fetch("/api/backups/destinations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: destName.trim(),
          type: "s3",
          bucket: destBucket.trim(),
          region: destRegion.trim() || "auto",
          endpoint: destEndpoint.trim() || null,
          prefix: destPrefix.trim() || "dbmanager-backups",
          accessKey: destAccessKey.trim(),
          secretKey: destSecretKey,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to add S3/R2 destination");
        return;
      }
      toast.success(`Added S3 destination "${destName.trim()}"`);
      setDestOpen(false);
      setDestName("");
      setDestBucket("");
      setDestEndpoint("");
      setDestAccessKey("");
      setDestSecretKey("");
      await refreshAll();
    } finally {
      setDestSaving(false);
    }
  }

  async function handleDeleteDestination(id: string) {
    try {
      const res = await fetch(
        `/api/backups/destinations?id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Cannot delete destination");
        return;
      }
      toast.success("Destination removed");
      await refreshAll();
    } catch {
      toast.error("Network error removing destination");
    }
  }

  const successRuns = runs.filter((r) => r.status === "success").length;

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Backups &amp; Snapshots
          </h1>
          <p className="text-sm text-muted-foreground">
            Run full database snapshots to local Dokploy volumes or S3 /
            Cloudflare R2, configure retention schedules, and download dumps in
            one click.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDestOpen(true)}
          >
            <Cloud className="size-4" />
            Add S3 / R2
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={backupableServers.length === 0}
            onClick={() => setSnapOpen(true)}
          >
            <Play className="size-4" />
            Backup Now
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Saved Snapshots</CardDescription>
              <HardDrive className="size-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {successRuns}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Available for instant download
          </CardFooter>
        </Card>

        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Backup Schedules</CardDescription>
              <CalendarClock className="size-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {schedules.length}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Cron-configured retention jobs
          </CardFooter>
        </Card>

        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Storage Destinations</CardDescription>
              <Cloud className="size-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {destinations.length}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Local volume &amp; S3 / Cloudflare R2
          </CardFooter>
        </Card>
      </div>

      <Tabs defaultValue="runs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="runs">Backup History ({runs.length})</TabsTrigger>
          <TabsTrigger value="schedules">
            Schedules ({schedules.length})
          </TabsTrigger>
          <TabsTrigger value="destinations">
            Destinations ({destinations.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="runs">
          <Card className="gap-0 overflow-hidden py-0 shadow-xs">
            <CardContent className="p-0">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="pl-4">Snapshot</TableHead>
                    <TableHead>Server</TableHead>
                    <TableHead>Destination</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-4 text-right">Download</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="h-24 text-center text-sm text-muted-foreground"
                      >
                        No backup snapshots yet. Click &ldquo;Backup Now&rdquo;
                        to create your first dump.
                      </TableCell>
                    </TableRow>
                  ) : (
                    runs.map((run) => (
                      <TableRow key={run.id}>
                        <TableCell className="pl-4">
                          <div
                            className="max-w-[240px] truncate font-mono text-xs font-medium"
                            title={run.fileName}
                          >
                            {run.fileName}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {new Date(run.createdAt).toLocaleString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="max-w-[160px] truncate" title={run.serverName}>
                            {run.serverName}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {run.databaseName.split("/").pop()}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div
                            className="max-w-[160px] truncate"
                            title={run.destinationName}
                          >
                            {run.destinationName}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {formatBytes(run.sizeBytes)}
                        </TableCell>
                        <TableCell>
                          {run.status === "success" ? (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 text-[11px] font-normal text-emerald-700 dark:text-emerald-300"
                            >
                              <CheckCircle2 className="size-3" />
                              Success
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="border-destructive/40 bg-destructive/10 text-[11px] font-normal text-destructive"
                              title={run.errorMessage ?? ""}
                            >
                              <XCircle className="size-3" />
                              Error
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          {run.status === "success" ? (
                            <Button asChild variant="outline" size="sm">
                              <a
                                href={`/api/backups/runs/${run.id}/download`}
                                download
                              >
                                <Download className="size-3.5" />
                                Download
                              </a>
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              —
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="schedules" className="space-y-3">
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={backupableServers.length === 0 || destinations.length === 0}
              onClick={() => setSchedOpen(true)}
            >
              <Plus className="size-4" />
              New Schedule
            </Button>
          </div>
          <Card className="gap-0 overflow-hidden py-0 shadow-xs">
            <CardContent className="p-0">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="pl-4">Server / Database</TableHead>
                    <TableHead>Destination</TableHead>
                    <TableHead>Cron</TableHead>
                    <TableHead>Retention</TableHead>
                    <TableHead>Last Run</TableHead>
                    <TableHead className="pr-4 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schedules.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="h-24 text-center text-sm text-muted-foreground"
                      >
                        No backup schedules configured yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    schedules.map((sched) => (
                      <TableRow key={sched.id}>
                        <TableCell className="pl-4 text-xs">
                          <div className="font-medium">{sched.serverName}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {sched.databaseName.split("/").pop()} ({sched.format.toUpperCase()})
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {sched.destinationName}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-[11px]" title="Evaluated in UTC">
                            {sched.cronExpression} UTC
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs tabular-nums">
                          Keep {sched.retentionCount}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {sched.lastRunAt
                            ? new Date(sched.lastRunAt).toLocaleString()
                            : "Never"}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={runningId === sched.id}
                              onClick={() => void handleRunScheduleNow(sched.id)}
                            >
                              {runningId === sched.id ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <Play className="size-3.5" />
                              )}
                              Run Now
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Delete backup schedule for ${sched.databaseName}`}
                              title="Delete schedule"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => void handleDeleteSchedule(sched.id)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="destinations" className="space-y-3">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {destinations.map((dest) => (
              <Card key={dest.id} className="shadow-xs">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                      {dest.type === "s3" ? (
                        <Cloud className="size-4 text-primary" />
                      ) : (
                        <HardDrive className="size-4 text-primary" />
                      )}
                      <span className="truncate">{dest.name}</span>
                    </CardTitle>
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {dest.type}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-muted-foreground">
                  {dest.type === "local" ? (
                    <p>Stored on persistent Docker volume inside DATA_DIR/backups.</p>
                  ) : (
                    <>
                      <p className="font-mono">Bucket: {dest.bucket}</p>
                      <p className="font-mono">Region: {dest.region || "auto"}</p>
                      {dest.endpoint && (
                        <p className="truncate font-mono">
                          Endpoint: {dest.endpoint}
                        </p>
                      )}
                      <p>Credentials encrypted with AES-256-GCM</p>
                    </>
                  )}
                </CardContent>
                {dest.id !== "local-default" && (
                  <CardFooter className="border-t pt-3 justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-destructive hover:text-destructive"
                      onClick={() => void handleDeleteDestination(dest.id)}
                    >
                      <Trash2 className="size-3.5" />
                      Remove
                    </Button>
                  </CardFooter>
                )}
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      {/* Instant Backup Dialog */}
      <Dialog open={snapOpen} onOpenChange={setSnapOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Run Database Backup Now</DialogTitle>
            <DialogDescription>
              Create a full database snapshot and save it to your local volume
              or S3/R2 destination.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRunSnapshot} className="space-y-4">
            <div className="space-y-2">
              <Label>Server</Label>
              <Select
                value={snapServerId}
                onValueChange={(id) => {
                  setSnapServerId(id);
                  const srv = backupableServers.find((s) => s.id === id);
                  if (srv?.databaseName) setSnapDbName(srv.databaseName);
                  setSnapFormat(srv?.engine === "mongodb" ? "json" : "sql");
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {backupableServers.map((srv) => (
                    <SelectItem key={srv.id} value={srv.id}>
                      {srv.name} ({srv.engine.toUpperCase()})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Database Name</Label>
              <Input
                value={snapDbName}
                onChange={(e) => setSnapDbName(e.target.value)}
                className="font-mono text-xs"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Destination</Label>
                <Select value={snapDestId} onValueChange={setSnapDestId}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {destinations.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Format</Label>
                <Select
                  value={snapFormat}
                  onValueChange={(v) => setSnapFormat(v as "sql" | "json")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {backupableServers.find((s) => s.id === snapServerId)?.engine !== "mongodb" && (
                      <SelectItem value="sql">SQL Dump (.sql)</SelectItem>
                    )}
                    <SelectItem value="json">JSON Archive (.json)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSnapOpen(false)}
                disabled={snapRunning}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={snapRunning}>
                {snapRunning ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Backing up...
                  </>
                ) : (
                  "Run Backup"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Schedule Dialog */}
      <Dialog
        open={schedOpen}
        onOpenChange={(next) => {
          if (!schedSaving) setSchedOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Backup Schedule</DialogTitle>
            <DialogDescription>
              Configure a recurring UTC cron backup policy and retention count.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSchedule} className="space-y-4">
            <div className="space-y-2">
              <Label>Server</Label>
              <Select
                value={schedServerId}
                onValueChange={(id) => {
                  setSchedServerId(id);
                  const srv = backupableServers.find((s) => s.id === id);
                  if (srv?.databaseName) setSchedDbName(srv.databaseName);
                  setSchedFormat(srv?.engine === "mongodb" ? "json" : "sql");
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {backupableServers.map((srv) => (
                    <SelectItem key={srv.id} value={srv.id}>
                      {srv.name} ({srv.engine.toUpperCase()})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Database Name</Label>
              <Input
                value={schedDbName}
                onChange={(e) => setSchedDbName(e.target.value)}
                className="font-mono text-xs"
                required
              />
            </div>
            <div className="space-y-2">
              <Label>Destination</Label>
              <Select value={schedDestId} onValueChange={setSchedDestId}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {destinations.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Cron Expression</Label>
              <Input
                value={schedCron}
                onChange={(e) => setSchedCron(e.target.value)}
                className="font-mono text-xs"
                required
              />
              <div className="flex flex-wrap gap-1">
                {CRON_PRESETS.map((p) => (
                  <Button
                    key={p.value}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setSchedCron(p.value)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Format</Label>
                <Select
                  value={schedFormat}
                  onValueChange={(v) => setSchedFormat(v as "sql" | "json")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {backupableServers.find((s) => s.id === schedServerId)?.engine !== "mongodb" && (
                      <SelectItem value="sql">SQL (.sql)</SelectItem>
                    )}
                    <SelectItem value="json">JSON (.json)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Retention (keep last N)</Label>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={schedRetention}
                  onChange={(e) => setSchedRetention(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSchedOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={schedSaving}>
                {schedSaving ? "Saving..." : "Save Schedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add S3 / R2 Destination Dialog */}
      <Dialog open={destOpen} onOpenChange={setDestOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add S3 / Cloudflare R2 Destination</DialogTitle>
            <DialogDescription>
              Store backups in AWS S3, Cloudflare R2, MinIO, or any S3-compatible
              object store. Keys are encrypted with AES-256-GCM.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateDestination} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Display Name</Label>
                <Input
                  required
                  value={destName}
                  onChange={(e) => setDestName(e.target.value)}
                  placeholder="Cloudflare R2 Backups"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Bucket Name</Label>
                <Input
                  required
                  value={destBucket}
                  onChange={(e) => setDestBucket(e.target.value)}
                  placeholder="dokploy-db-backups"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Region</Label>
                <Input
                  value={destRegion}
                  onChange={(e) => setDestRegion(e.target.value)}
                  placeholder="auto (R2) or us-east-1"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Key Prefix</Label>
                <Input
                  value={destPrefix}
                  onChange={(e) => setDestPrefix(e.target.value)}
                  placeholder="dbmanager-backups"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Custom Endpoint (required for R2 / MinIO)</Label>
              <Input
                value={destEndpoint}
                onChange={(e) => setDestEndpoint(e.target.value)}
                placeholder="https://<account-id>.r2.cloudflarestorage.com"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Access Key ID</Label>
                <Input
                  required
                  value={destAccessKey}
                  onChange={(e) => setDestAccessKey(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Secret Access Key</Label>
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={destSecretKey}
                  onChange={(e) => setDestSecretKey(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDestOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={destSaving}>
                {destSaving ? "Saving..." : "Save Destination"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
