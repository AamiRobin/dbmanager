"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  FolderKanban,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import { copyToClipboard } from "@/lib/clipboard";
import type { PublicServer } from "@/lib/db/schema";
import type { ConnectionSnippets } from "@/lib/snippets";

interface LinkedProjectRef {
  projectDbId: string;
  projectId: string;
  projectName: string;
  databaseName: string;
}

interface ServerUserRow {
  username: string;
  host?: string;
  superuser?: boolean;
  roles?: string[];
  linkedProjects: LinkedProjectRef[];
}

interface ResetResult {
  username: string;
  password: string;
  databaseName: string;
  syncedProjectDbCount: number;
  snippets: ConnectionSnippets;
}

export interface UsersManagerProps {
  server: PublicServer;
  selectedDatabase?: string;
}

const PROTECTED_USERS = new Set([
  "postgres",
  "root",
  "admin",
  "mariadb.sys",
  "mysql.sys",
  "mysql.session",
  "mysql.infoschema",
]);

function generateStrongPassword(): string {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789_-";
  const bytes = new Uint8Array(24);
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  return "";
}

export function UsersManager({ server, selectedDatabase }: UsersManagerProps) {
  const [users, setUsers] = React.useState<ServerUserRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");

  // Reset password dialog state
  const [resetTarget, setResetTarget] = React.useState<ServerUserRow | null>(
    null
  );
  const [passwordMode, setPasswordMode] = React.useState<"auto" | "custom">(
    "auto"
  );
  const [customPassword, setCustomPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [resetting, setResetting] = React.useState(false);
  const [resetError, setResetError] = React.useState<string | null>(null);
  const [resetResult, setResetResult] = React.useState<ResetResult | null>(
    null
  );
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  // Drop user confirm state
  const [dropTarget, setDropTarget] = React.useState<ServerUserRow | null>(
    null
  );

  const abortRef = React.useRef<AbortController | null>(null);

  const loadUsers = React.useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedDatabase) {
        params.set("database", selectedDatabase);
      }
      const res = await fetch(
        `/api/servers/${server.id}/users?${params.toString()}`,
        { signal: controller.signal }
      );
      const data = (await res.json().catch(() => ({}))) as {
        users?: ServerUserRow[];
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setError(data.error ?? "Failed to load database users");
        setUsers([]);
        return;
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
      setError("Network error loading database users");
      setUsers([]);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [selectedDatabase, server.id]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadUsers]);

  function openResetModal(user: ServerUserRow) {
    setResetTarget(user);
    setPasswordMode("auto");
    setCustomPassword("");
    setShowPassword(false);
    setResetError(null);
    setResetResult(null);
  }

  async function handleResetSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!resetTarget) return;
    if (passwordMode === "custom" && customPassword.trim().length < 8) {
      setResetError("Custom password must be at least 8 characters.");
      return;
    }

    setResetting(true);
    setResetError(null);
    try {
      const targetDb =
        resetTarget.linkedProjects[0]?.databaseName ||
        selectedDatabase ||
        server.databaseName ||
        undefined;

      const res = await fetch(`/api/servers/${server.id}/users`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: resetTarget.username,
          password: passwordMode === "custom" ? customPassword.trim() : "",
          database: targetDb,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ResetResult & {
        error?: string;
      };
      if (!res.ok || !data.password || !data.snippets) {
        setResetError(data.error ?? "Failed to reset database password");
        return;
      }

      setResetResult(data);
      toast.success(
        data.syncedProjectDbCount > 0
          ? `Password updated for "${data.username}" and synced to Project Vault`
          : `Password updated for "${data.username}"`
      );
    } catch {
      setResetError("Network error resetting password");
    } finally {
      setResetting(false);
    }
  }

  async function handleConfirmDrop() {
    if (!dropTarget) return;
    const res = await fetch(`/api/servers/${server.id}/users`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: dropTarget.username,
        confirmName: dropTarget.username,
        database: selectedDatabase || undefined,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to drop user");
    }
    toast.success(`Dropped user "${dropTarget.username}"`);
    await loadUsers();
  }

  async function handleCopy(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } else {
      toast.error("Clipboard unavailable — please select and copy manually");
    }
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        (u.roles ?? []).some((r) => r.toLowerCase().includes(q)) ||
        u.linkedProjects.some(
          (p) =>
            p.projectName.toLowerCase().includes(q) ||
            p.databaseName.toLowerCase().includes(q)
        )
    );
  }, [search, users]);

  return (
    <div className="flex h-full flex-col overflow-auto p-4 lg:p-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-primary" />
              <h2 className="text-base font-semibold tracking-tight">
                Database Users &amp; Passwords
              </h2>
              <Badge variant="secondary" className="font-mono text-[11px]">
                {users.length}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Reset passwords for any database user on{" "}
              <span className="font-medium text-foreground">{server.name}</span>
              . Users linked to a Project automatically sync their encrypted
              vault credentials and{" "}
              <code className="font-mono text-[11px]">DATABASE_URL</code>{" "}
              snippets.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter users..."
              className="h-8 w-44 text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => void loadUsers()}
              disabled={loading}
            >
              <RefreshCw
                className={`size-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </div>

        {server.readOnly && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <Lock className="size-3.5 shrink-0" />
            <span>
              <strong>Read-Only Safe Mode</strong> is enabled for this server.
              Password resets and user drops are disabled until you turn off
              Read-Only Safe Mode in{" "}
              <Link href="/servers" className="underline">
                Servers
              </Link>
              .
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        <Card className="gap-0 overflow-hidden py-0 shadow-xs">
          <CardHeader className="sr-only">
            <CardTitle>Server Users</CardTitle>
            <CardDescription>
              Database roles and credentials on {server.name}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">Username / Role</TableHead>
                  <TableHead>Privileges</TableHead>
                  <TableHead>Linked Project DB</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 3 }).map((_, idx) => (
                    <TableRow key={idx}>
                      <TableCell className="pl-4">
                        <Skeleton className="h-4 w-36" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-20" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-32" />
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Skeleton className="ml-auto h-7 w-28" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : filtered.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No users found matching your filter.
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((user) => {
                    const isProtected =
                      Boolean(user.superuser) ||
                      PROTECTED_USERS.has(user.username.toLowerCase());
                    return (
                      <TableRow key={`${user.username}@${user.host ?? ""}`}>
                        <TableCell className="pl-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-medium">
                              {user.username}
                            </span>
                            {user.host && (
                              <span className="font-mono text-[11px] text-muted-foreground">
                                @{user.host}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {user.superuser && (
                              <Badge
                                variant="outline"
                                className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                              >
                                <ShieldAlert className="size-2.5" />
                                Superuser
                              </Badge>
                            )}
                            {(user.roles ?? []).map((role) => (
                              <Badge
                                key={role}
                                variant="secondary"
                                className="font-mono text-[10px] font-normal"
                              >
                                {role}
                              </Badge>
                            ))}
                            {!user.superuser &&
                              (!user.roles || user.roles.length === 0) && (
                                <span className="text-xs text-muted-foreground">
                                  Standard
                                </span>
                              )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {user.linkedProjects.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {user.linkedProjects.map((ref) => (
                                <Link
                                  key={ref.projectDbId}
                                  href={`/projects/${ref.projectId}`}
                                  className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-0.5 text-[11px] hover:bg-accent"
                                >
                                  <FolderKanban className="size-3 text-primary" />
                                  <span className="font-medium">
                                    {ref.projectName}
                                  </span>
                                  <span className="font-mono text-muted-foreground">
                                    / {ref.databaseName}
                                  </span>
                                </Link>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              —
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              disabled={server.readOnly}
                              onClick={() => openResetModal(user)}
                            >
                              <KeyRound className="size-3.5" />
                              Reset Password
                            </Button>
                            {!isProtected && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="size-7 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                disabled={server.readOnly}
                                aria-label={`Drop user ${user.username}`}
                                title={`Drop user ${user.username}`}
                                onClick={() => setDropTarget(user)}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            )}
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
      </div>

      {/* Reset Database User Password Modal */}
      <Dialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setResetTarget(null);
            setResetResult(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {!resetResult ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <KeyRound className="size-4 text-primary" />
                  Reset Password for{" "}
                  <span className="font-mono">{resetTarget?.username}</span>
                </DialogTitle>
                <DialogDescription>
                  Updates the live password directly on{" "}
                  <strong>{server.name}</strong>.
                  {resetTarget && resetTarget.linkedProjects.length > 0 && (
                    <>
                      {" "}
                      Linked Project Vault credentials will automatically sync.
                    </>
                  )}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    Any application currently connected as{" "}
                    <code className="font-mono font-semibold">
                      {resetTarget?.username}
                    </code>{" "}
                    will need its{" "}
                    <code className="font-mono">DATABASE_URL</code> updated
                    after resetting.
                    {resetTarget?.superuser && (
                      <>
                        {" "}
                        <strong>Warning:</strong> This is a superuser/admin
                        account — if DB Manager itself connects with this user,
                        update the saved server password on{" "}
                        <Link href="/servers" className="underline">
                          Servers
                        </Link>{" "}
                        right after.
                      </>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={passwordMode === "auto" ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setPasswordMode("auto");
                      setResetError(null);
                    }}
                  >
                    <Sparkles className="size-3.5" />
                    Auto-Generate Strong
                  </Button>
                  <Button
                    type="button"
                    variant={passwordMode === "custom" ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setPasswordMode("custom");
                      setResetError(null);
                    }}
                  >
                    <KeyRound className="size-3.5" />
                    Set Custom Password
                  </Button>
                </div>

                {passwordMode === "custom" ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="reset-custom-pw">New Password</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          setCustomPassword(generateStrongPassword());
                          setShowPassword(true);
                        }}
                      >
                        <Sparkles className="size-3" />
                        Generate
                      </Button>
                    </div>
                    <div className="relative">
                      <Input
                        id="reset-custom-pw"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        value={customPassword}
                        onChange={(e) => setCustomPassword(e.target.value)}
                        placeholder="Enter at least 8 characters"
                        className="pr-9 font-mono text-xs"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute top-2 right-2.5 text-muted-foreground hover:text-foreground"
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                      >
                        {showPassword ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    A cryptographically random 24-character password will be
                    generated and displayed once with ready-to-copy connection
                    snippets.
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
                    disabled={resetting}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={resetting}>
                    {resetting ? (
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
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <Check className="size-4" />
                  Password Reset Complete
                </DialogTitle>
                <DialogDescription>
                  Copy the new credentials for{" "}
                  <code className="font-mono font-semibold text-foreground">
                    {resetResult.username}
                  </code>
                  .
                  {resetResult.syncedProjectDbCount > 0 && (
                    <>
                      {" "}
                      Updated {resetResult.syncedProjectDbCount} linked Project
                      Vault record(s).
                    </>
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">
                      New Password
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => handleCopy("pw", resetResult.password)}
                    >
                      {copiedKey === "pw" ? (
                        <Check className="size-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                      {copiedKey === "pw" ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs break-all">
                    {resetResult.password}
                  </pre>
                </div>

                <Tabs defaultValue="env">
                  <TabsList className="grid w-full grid-cols-4">
                    <TabsTrigger value="env">.env</TabsTrigger>
                    <TabsTrigger value="prisma">Prisma</TabsTrigger>
                    <TabsTrigger value="drizzle">Drizzle</TabsTrigger>
                    <TabsTrigger value="cli">CLI</TabsTrigger>
                  </TabsList>
                  <TabsContent value="env" className="mt-2 space-y-1.5">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          handleCopy("env", resetResult.snippets.envSnippet)
                        }
                      >
                        {copiedKey === "env" ? (
                          <Check className="size-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedKey === "env" ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs break-all whitespace-pre-wrap">
                      {resetResult.snippets.envSnippet}
                    </pre>
                  </TabsContent>
                  <TabsContent value="prisma" className="mt-2 space-y-1.5">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          handleCopy(
                            "prisma",
                            resetResult.snippets.prismaSnippet
                          )
                        }
                      >
                        {copiedKey === "prisma" ? (
                          <Check className="size-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedKey === "prisma" ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap">
                      {resetResult.snippets.prismaSnippet}
                    </pre>
                  </TabsContent>
                  <TabsContent value="drizzle" className="mt-2 space-y-1.5">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          handleCopy(
                            "drizzle",
                            resetResult.snippets.drizzleSnippet
                          )
                        }
                      >
                        {copiedKey === "drizzle" ? (
                          <Check className="size-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedKey === "drizzle" ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap">
                      {resetResult.snippets.drizzleSnippet}
                    </pre>
                  </TabsContent>
                  <TabsContent value="cli" className="mt-2 space-y-1.5">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          handleCopy("cli", resetResult.snippets.cliCommand)
                        }
                      >
                        {copiedKey === "cli" ? (
                          <Check className="size-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedKey === "cli" ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs break-all whitespace-pre-wrap">
                      {resetResult.snippets.cliCommand}
                    </pre>
                  </TabsContent>
                </Tabs>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  onClick={() => {
                    setResetTarget(null);
                    setResetResult(null);
                  }}
                >
                  Done
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmNameDialog
        open={dropTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDropTarget(null);
        }}
        title="Drop Database User"
        description={`Permanently drops user "${dropTarget?.username ?? ""}" from ${server.name}. Databases owned by this role may block dropping until reassigned.`}
        targetName={dropTarget?.username ?? ""}
        targetLabel="username"
        confirmLabel="Drop User"
        onConfirm={handleConfirmDrop}
      />
    </div>
  );
}
