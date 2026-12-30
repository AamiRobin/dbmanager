"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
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
import type { AuditLogRow } from "@/lib/db/schema";

function formatTimestamp(ms: number): string {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

export function AuditLogViewer({
  initialLogs,
}: {
  initialLogs: AuditLogRow[];
}) {
  const [logs, setLogs] = React.useState<AuditLogRow[]>(initialLogs);
  const [loading, setLoading] = React.useState(false);
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [searchQuery, setSearchQuery] = React.useState("");

  async function refreshLogs() {
    setLoading(true);
    try {
      const res = await fetch("/api/audit?limit=200");
      const data = (await res.json().catch(() => ({}))) as {
        logs?: AuditLogRow[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to refresh audit log");
        return;
      }
      if (Array.isArray(data.logs)) {
        setLogs(data.logs);
      }
    } catch {
      toast.error("Network error refreshing audit log");
    } finally {
      setLoading(false);
    }
  }

  const filteredLogs = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (statusFilter !== "all" && entry.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.actor.toLowerCase().includes(q) ||
        (entry.target ?? "").toLowerCase().includes(q) ||
        (entry.details ?? "").toLowerCase().includes(q) ||
        (entry.ip ?? "").toLowerCase().includes(q)
      );
    });
  }, [logs, searchQuery, statusFilter]);

  const successCount = logs.filter((l) => l.status === "success").length;
  const blockedOrFailedCount = logs.filter(
    (l) => l.status === "blocked" || l.status === "failure"
  ).length;

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Audit Log</h1>
          <p className="text-sm text-muted-foreground">
            Immutable security trail of logins, server changes, provisioning,
            drops, and blocked read-only writes.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refreshLogs()}
          disabled={loading}
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Recorded Events</CardDescription>
              <ShieldCheck className="size-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {logs.length}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Stored in local encrypted metadata DB
          </CardFooter>
        </Card>

        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Succeeded</CardDescription>
              <CheckCircle2 className="size-4 text-emerald-500" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {successCount}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Authenticated & permitted operations
          </CardFooter>
        </Card>

        <Card className="bg-gradient-to-t from-primary/[0.03] to-card dark:bg-card justify-between gap-2 py-5 shadow-xs">
          <CardHeader className="pb-0">
            <div className="flex items-center justify-between">
              <CardDescription>Blocked / Failed</CardDescription>
              <ShieldAlert className="size-4 text-amber-500" />
            </div>
            <CardTitle className="text-2xl font-semibold tabular-nums">
              {blockedOrFailedCount}
            </CardTitle>
          </CardHeader>
          <CardFooter className="pt-1 text-xs text-muted-foreground">
            Rate limits, bad logins, & safe-mode blocks
          </CardFooter>
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden py-0 shadow-xs">
        <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search actions, targets, or IPs..."
              className="h-9 pl-8 text-sm"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger size="sm" className="w-[150px]">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="success">Success</SelectItem>
              <SelectItem value="blocked">Blocked</SelectItem>
              <SelectItem value="failure">Failure</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <CardContent className="p-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">Time</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Target</TableHead>
                <TableHead className="pr-4">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredLogs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="h-24 text-center text-sm text-muted-foreground"
                  >
                    No audit events recorded yet.
                  </TableCell>
                </TableRow>
              ) : (
                filteredLogs.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="pl-4 font-mono text-xs text-muted-foreground">
                      {formatTimestamp(entry.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className="font-mono text-[11px] font-normal"
                      >
                        {entry.action}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {entry.status === "success" ? (
                        <Badge
                          variant="outline"
                          className="border-emerald-500/30 bg-emerald-500/10 text-[11px] font-normal text-emerald-700 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="size-3" />
                          Success
                        </Badge>
                      ) : entry.status === "blocked" ? (
                        <Badge
                          variant="outline"
                          className="border-amber-500/30 bg-amber-500/10 text-[11px] font-normal text-amber-700 dark:text-amber-300"
                        >
                          <ShieldAlert className="size-3" />
                          Blocked
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="border-destructive/40 bg-destructive/10 text-[11px] font-normal text-destructive"
                        >
                          <XCircle className="size-3" />
                          Failure
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-medium">{entry.actor}</div>
                      {entry.ip && (
                        <div className="font-mono text-[10px] text-muted-foreground">
                          {entry.ip}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate font-mono text-xs">
                      {entry.target ?? "—"}
                    </TableCell>
                    <TableCell
                      className="max-w-[260px] truncate pr-4 text-xs text-muted-foreground"
                      title={entry.details ?? ""}
                    >
                      {entry.details ?? "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
