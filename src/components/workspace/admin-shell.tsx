"use client";

import * as React from "react";
import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Check,
  ChevronsUpDown,
  Copy,
  Database,
  FolderKanban,
  HardDriveDownload,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  Network,
  Plus,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/clipboard";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Toaster } from "@/components/ui/sonner";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { CommandPalette } from "@/components/workspace/command-palette";
import type { DbEngine, PublicServer } from "@/lib/db/schema";

const ENGINE_DOT: Record<DbEngine, { dot: string; short: string }> = {
  postgres: { dot: "bg-blue-500", short: "PG" },
  mariadb: { dot: "bg-amber-500", short: "MARIA" },
  mysql: { dot: "bg-orange-500", short: "MYSQL" },
  mongodb: { dot: "bg-emerald-500", short: "MONGO" },
  redis: { dot: "bg-rose-500", short: "REDIS" },
  sqlite: { dot: "bg-violet-500", short: "SQLITE" },
};

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener("dbm-theme-change", callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener("dbm-theme-change", callback);
    window.removeEventListener("storage", callback);
  };
}

function getThemeSnapshot(): boolean {
  return document.documentElement.classList.contains("dark");
}

function getServerThemeSnapshot(): boolean {
  return false;
}

function toggleGlobalTheme(currentlyDark: boolean) {
  const nextDark = !currentlyDark;
  document.documentElement.classList.toggle("dark", nextDark);
  try {
    window.localStorage.setItem("dbm-theme", nextDark ? "dark" : "light");
  } catch {
    // Ignore storage access errors
  }
  window.dispatchEvent(
    new CustomEvent("dbm-theme-change", { detail: { isDark: nextDark } })
  );
}

interface AppSidebarProps {
  servers: PublicServer[];
  loadingServers: boolean;
  username: string;
}

function AppSidebar({ servers, loadingServers, username }: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { isMobile } = useSidebar();
  const [signingOut, setSigningOut] = React.useState(false);
  const [securityOpen, setSecurityOpen] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState(false);

  const hashCommand = `node -e "const b=require('bcryptjs'); console.log(b.hashSync('YOUR_NEW_PASSWORD', 12))"`;

  async function handleCopyHashCmd() {
    const ok = await copyToClipboard(hashCommand);
    if (ok) {
      setCopiedCmd(true);
      toast.success("Copied password hash command");
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } else {
      toast.error("Clipboard unavailable — please select and copy manually");
    }
  }

  const isDark = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        toast.error("Failed to sign out");
        return;
      }
      router.push("/login");
      router.refresh();
    } catch {
      toast.error("Network error signing out");
    } finally {
      setSigningOut(false);
    }
  }

  const initials = (username || "AD").slice(0, 2).toUpperCase();

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="DB Manager">
              <Link href="/">
                <div className="bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
                  <Database className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold tracking-tight">
                    DB Manager
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    Dokploy Control Panel
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Platform</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/"}
                  tooltip="Dashboard"
                >
                  <Link href="/">
                    <LayoutDashboard />
                    <span>Dashboard</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname.startsWith("/projects")}
                  tooltip="Projects"
                >
                  <Link href="/projects">
                    <FolderKanban />
                    <span>Projects</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/servers"}
                  tooltip="Servers"
                >
                  <Link href="/servers">
                    <Server />
                    <span>Servers</span>
                  </Link>
                </SidebarMenuButton>
                {servers.length > 0 && (
                  <SidebarMenuBadge>{servers.length}</SidebarMenuBadge>
                )}
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/backups"}
                  tooltip="Backups"
                >
                  <Link href="/backups">
                    <HardDriveDownload />
                    <span>Backups</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/audit"}
                  tooltip="Audit Log"
                >
                  <Link href="/audit">
                    <Shield />
                    <span>Audit Log</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Connections</SidebarGroupLabel>
          <SidebarGroupAction asChild title="Add Server">
            <Link href="/servers" aria-label="Add Server">
              <Plus />
            </Link>
          </SidebarGroupAction>
          <SidebarGroupContent>
            <SidebarMenu>
              {loadingServers && servers.length === 0 ? (
                <>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                </>
              ) : servers.length === 0 ? (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild tooltip="Add your first server">
                    <Link
                      href="/servers"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <Plus />
                      <span>Add first server</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ) : (
                servers.map((srv) => {
                  const href = `/servers/${srv.id}`;
                  const active = pathname === href;
                  const meta = ENGINE_DOT[srv.engine];
                  return (
                    <SidebarMenuItem key={srv.id}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={`${srv.name} (${meta.short})`}
                      >
                        <Link href={href} className="min-w-0">
                          <span
                            className="flex size-4 shrink-0 items-center justify-center"
                            aria-hidden="true"
                          >
                            <span
                              className={`size-2 rounded-full ${meta.dot}`}
                            />
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {srv.name}
                          </span>
                          <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                            {meta.short}
                          </span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="mt-auto">
          <SidebarGroupLabel>Environment</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="sm"
                  tooltip="dokploy-network"
                  className="pointer-events-none text-muted-foreground"
                >
                  <Network />
                  <span className="font-mono text-xs">dokploy-network</span>
                </SidebarMenuButton>
                <SidebarMenuBadge>
                  <span className="size-2 rounded-full bg-emerald-500" />
                </SidebarMenuBadge>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="sm"
                  tooltip="Encrypted at rest (AES-256-GCM)"
                  className="pointer-events-none text-muted-foreground"
                >
                  <ShieldCheck />
                  <span className="text-xs">AES-256-GCM Vault</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                >
                  <Avatar className="size-8 rounded-lg border">
                    <AvatarFallback className="rounded-lg bg-primary/10 text-primary font-semibold">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{username}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      Administrator
                    </span>
                  </div>
                  <ChevronsUpDown className="ml-auto size-4 text-muted-foreground" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
                side={isMobile ? "bottom" : "right"}
                align="end"
                sideOffset={4}
              >
                <DropdownMenuLabel className="p-0 font-normal">
                  <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                    <Avatar className="size-8 rounded-lg border">
                      <AvatarFallback className="rounded-lg bg-primary/10 text-primary font-semibold">
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-medium">{username}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        Single-admin session
                      </span>
                    </div>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem asChild>
                    <Link href="/servers">
                      <Server className="size-4" />
                      Manage Servers
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setSecurityOpen(true)}>
                    <KeyRound className="size-4" />
                    Security &amp; Admin Password
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => toggleGlobalTheme(isDark)}
                  >
                    {isDark ? (
                      <Sun className="size-4" />
                    ) : (
                      <Moon className="size-4" />
                    )}
                    {isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                  className="text-destructive focus:text-destructive"
                >
                  <LogOut className="size-4" />
                  {signingOut ? "Signing out..." : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />

      <Dialog open={securityOpen} onOpenChange={setSecurityOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Security &amp; Password Management
            </DialogTitle>
            <DialogDescription>
              Overview of how DB Manager protects your admin session, server
              credentials, and per-project database passwords.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3">
              <div>
                <span className="text-[11px] text-muted-foreground">
                  Admin Account
                </span>
                <p className="mt-0.5 font-mono font-medium">{username}</p>
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground">
                  Credential Vault
                </span>
                <p className="mt-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                  AES-256-GCM Active
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="font-medium text-foreground">
                Where to reset database passwords:
              </p>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                <li>
                  <strong className="text-foreground">
                    Project databases:
                  </strong>{" "}
                  Open{" "}
                  <Link
                    href="/projects"
                    onClick={() => setSecurityOpen(false)}
                    className="underline text-foreground"
                  >
                    Projects
                  </Link>{" "}
                  → select your project → click{" "}
                  <strong className="text-foreground">Reset Password</strong>{" "}
                  (auto-generate or set custom password).
                </li>
                <li>
                  <strong className="text-foreground">
                    Any database user/role:
                  </strong>{" "}
                  Open any server in{" "}
                  <Link
                    href="/servers"
                    onClick={() => setSecurityOpen(false)}
                    className="underline text-foreground"
                  >
                    Servers
                  </Link>{" "}
                  → click the <strong className="text-foreground">Users</strong>{" "}
                  tab → click{" "}
                  <strong className="text-foreground">Reset Password</strong>.
                </li>
                <li>
                  <strong className="text-foreground">
                    Saved server admin credentials:
                  </strong>{" "}
                  Open{" "}
                  <Link
                    href="/servers"
                    onClick={() => setSecurityOpen(false)}
                    className="underline text-foreground"
                  >
                    Servers
                  </Link>{" "}
                  → <code className="font-mono">···</code> →{" "}
                  <strong className="text-foreground">
                    Edit Connection &amp; Password
                  </strong>
                  .
                </li>
              </ul>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">
                  Rotate Control Panel Admin Login (Dokploy Env Var)
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => void handleCopyHashCmd()}
                >
                  {copiedCmd ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  {copiedCmd ? "Copied" : "Copy"}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all">
                {hashCommand}
              </pre>
              <p className="text-[11px] text-muted-foreground">
                Paste the generated hash into{" "}
                <code className="font-mono text-foreground">
                  ADMIN_PASSWORD_HASH
                </code>{" "}
                in Dokploy Environment Variables and redeploy.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" onClick={() => setSecurityOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Sidebar>
  );
}

function AdminShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [servers, setServers] = React.useState<PublicServer[]>([]);
  const [loadingServers, setLoadingServers] = React.useState(true);
  const [username, setUsername] = React.useState("admin");
  const [commandOpen, setCommandOpen] = React.useState(false);

  const isDark = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  const isLoginRoute = pathname === "/login";

  const fetchShellData = React.useCallback(async () => {
    if (isLoginRoute) return;
    try {
      const [serversRes, meRes] = await Promise.all([
        fetch("/api/servers"),
        fetch("/api/auth/me"),
      ]);
      if (serversRes.ok) {
        const data = (await serversRes.json().catch(() => ({}))) as {
          servers?: PublicServer[];
        };
        if (Array.isArray(data.servers)) {
          setServers(data.servers);
        }
      }
      if (meRes.ok) {
        const me = (await meRes.json().catch(() => ({}))) as {
          user?: { username?: string };
          username?: string;
        };
        const name = me.user?.username ?? me.username;
        if (name) {
          setUsername(name);
        }
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingServers(false);
    }
  }, [isLoginRoute]);

  React.useEffect(() => {
    if (isLoginRoute) return;
    const timer = window.setTimeout(() => {
      void fetchShellData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchShellData, isLoginRoute, pathname]);

  React.useEffect(() => {
    if (isLoginRoute) return;
    function onServersChanged() {
      void fetchShellData();
    }
    window.addEventListener("dbm-servers-changed", onServersChanged);
    return () => {
      window.removeEventListener("dbm-servers-changed", onServersChanged);
    };
  }, [fetchShellData, isLoginRoute]);

  if (isLoginRoute) {
    return (
      <div className="relative flex min-h-svh flex-col bg-background">
        <div className="fixed top-4 right-4 z-50">
          <ThemeToggle />
        </div>
        {children}
        <Toaster />
      </div>
    );
  }

  const serverIdMatch = pathname.match(/^\/servers\/([^/]+)$/);
  const activeServer = serverIdMatch
    ? servers.find((s) => s.id === serverIdMatch[1])
    : null;

  return (
    <SidebarProvider>
      <AppSidebar
        servers={servers}
        loadingServers={loadingServers}
        username={username}
      />
      <SidebarInset className="overflow-x-clip">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
          <div className="flex items-center gap-2 min-w-0">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-1 data-[orientation=vertical]:h-4"
            />
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem className="hidden md:block">
                  <BreadcrumbLink asChild>
                    <Link href="/">DB Manager</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:block" />
                {pathname === "/" ? (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Dashboard
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                ) : pathname === "/projects" ? (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Projects
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                ) : pathname.startsWith("/projects/") ? (
                  <>
                    <BreadcrumbItem className="hidden sm:block">
                      <BreadcrumbLink asChild>
                        <Link href="/projects">Projects</Link>
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden sm:block" />
                    <BreadcrumbItem>
                      <BreadcrumbPage className="font-medium">
                        Project Detail
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : pathname === "/backups" ? (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Backups
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                ) : pathname === "/servers" ? (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Servers
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                ) : pathname === "/audit" ? (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Audit Log
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                ) : serverIdMatch ? (
                  <>
                    <BreadcrumbItem className="hidden sm:block">
                      <BreadcrumbLink asChild>
                        <Link href="/servers">Servers</Link>
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden sm:block" />
                    <BreadcrumbItem>
                      <BreadcrumbPage className="flex items-center gap-2 font-medium">
                        <span className="truncate max-w-[200px] sm:max-w-xs">
                          {activeServer?.name ?? "Workspace"}
                        </span>
                        {activeServer && (
                          <Badge
                            variant="secondary"
                            className="h-5 px-1.5 font-mono text-[10px] uppercase"
                          >
                            {activeServer.engine}
                          </Badge>
                        )}
                        {activeServer?.readOnly && (
                          <Badge
                            variant="outline"
                            className="h-5 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-normal text-amber-700 dark:text-amber-300"
                          >
                            <Lock className="size-2.5" />
                            Read-Only
                          </Badge>
                        )}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium">
                      Overview
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="hidden sm:inline-flex h-8 w-44 justify-between px-2.5 text-xs text-muted-foreground font-normal shadow-none"
              onClick={() => setCommandOpen(true)}
            >
              <span className="flex items-center gap-1.5">
                <Search className="size-3.5" />
                <span>Quick jump...</span>
              </span>
              <kbd className="rounded border bg-muted px-1 py-0.5 font-mono text-[10px]">
                ⌘K
              </kbd>
            </Button>
            <Badge
              variant="outline"
              className="hidden lg:inline-flex items-center gap-1.5 font-mono text-[11px] font-normal text-muted-foreground"
            >
              <span className="size-1.5 rounded-full bg-emerald-500" />
              dokploy-network
            </Badge>
            <ThemeToggle />
          </div>
        </header>

        <div className="flex flex-1 flex-col min-h-0">{children}</div>
      </SidebarInset>
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        servers={servers}
        isDark={isDark}
        onToggleTheme={() => toggleGlobalTheme(isDark)}
      />
      <Toaster />
    </SidebarProvider>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh w-full flex-col bg-background">
          {children}
        </div>
      }
    >
      <AdminShellInner>{children}</AdminShellInner>
    </Suspense>
  );
}
