"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Database,
  FolderKanban,
  HardDriveDownload,
  LayoutDashboard,
  Lock,
  Moon,
  Search,
  Server,
  Shield,
  Sun,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { PublicServer } from "@/lib/db/schema";

interface CommandItem {
  id: string;
  group: "Navigation" | "Connections" | "Actions";
  label: string;
  subtitle?: string;
  badge?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  servers: PublicServer[];
  isDark: boolean;
  onToggleTheme: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  servers,
  isDark,
  onToggleTheme,
}: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [selectedIndex, setSelectedIndex] = React.useState(0);

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const next = !open;
        onOpenChange(next);
        if (!next) {
          setQuery("");
          setSelectedIndex(0);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange, open]);

  const items = React.useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      {
        id: "nav-dashboard",
        group: "Navigation",
        label: "Dashboard",
        subtitle: "Cluster overview & KPIs",
        icon: <LayoutDashboard className="size-4" />,
        onSelect: () => router.push("/"),
      },
      {
        id: "nav-projects",
        group: "Navigation",
        label: "Projects",
        subtitle: "Manage per-project isolated DBs & credentials",
        icon: <FolderKanban className="size-4" />,
        onSelect: () => router.push("/projects"),
      },
      {
        id: "nav-servers",
        group: "Navigation",
        label: "Server Connections",
        subtitle: "Add, edit, or test database servers",
        icon: <Server className="size-4" />,
        onSelect: () => router.push("/servers"),
      },
      {
        id: "nav-backups",
        group: "Navigation",
        label: "Backups & Snapshots",
        subtitle: "Local & S3/R2 scheduled dumps & downloads",
        icon: <HardDriveDownload className="size-4" />,
        onSelect: () => router.push("/backups"),
      },
      {
        id: "nav-audit",
        group: "Navigation",
        label: "Audit Log",
        subtitle: "Inspect security events & blocked writes",
        icon: <Shield className="size-4" />,
        onSelect: () => router.push("/audit"),
      },
    ];

    const serverItems: CommandItem[] = servers.map((srv) => ({
      id: `srv-${srv.id}`,
      group: "Connections",
      label: srv.name,
      subtitle: srv.host
        ? `${srv.host}${srv.port ? `:${srv.port}` : ""}`
        : srv.databaseName || srv.engine,
      badge: srv.readOnly ? `${srv.engine.toUpperCase()} · RO` : srv.engine.toUpperCase(),
      icon: srv.readOnly ? (
        <Lock className="size-4 text-amber-500" />
      ) : (
        <Database className="size-4" />
      ),
      onSelect: () => router.push(`/servers/${srv.id}`),
    }));

    const actions: CommandItem[] = [
      {
        id: "action-theme",
        group: "Actions",
        label: isDark ? "Switch to Light Mode" : "Switch to Dark Mode",
        subtitle: "Toggle interface appearance",
        icon: isDark ? <Sun className="size-4" /> : <Moon className="size-4" />,
        onSelect: onToggleTheme,
      },
    ];

    return [...base, ...serverItems, ...actions];
  }, [isDark, onToggleTheme, router, servers]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.subtitle ?? "").toLowerCase().includes(q) ||
        (item.badge ?? "").toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  const safeIndex =
    filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);

  function runItem(item: CommandItem) {
    onOpenChange(false);
    setQuery("");
    item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (e.key === "Enter" && filtered[safeIndex]) {
      e.preventDefault();
      runItem(filtered[safeIndex]);
    }
  }

  const groups = React.useMemo(() => {
    const order: Array<CommandItem["group"]> = [
      "Navigation",
      "Connections",
      "Actions",
    ];
    return order
      .map((name) => ({
        name,
        items: filtered.filter((i) => i.group === name),
      }))
      .filter((g) => g.items.length > 0);
  }, [filtered]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery("");
          setSelectedIndex(0);
        }
      }}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="sr-only">
          <DialogTitle>Command Palette</DialogTitle>
          <DialogDescription>
            Quickly navigate to servers, pages, or actions.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center border-b px-3">
          <Search className="mr-2 size-4 shrink-0 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Jump to server, page, or action..."
            className="h-11 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
          />
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No matching commands or servers.
            </p>
          ) : (
            <div className="space-y-2">
              {groups.map((group) => (
                <div key={group.name} className="space-y-1">
                  <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    {group.name}
                  </div>
                  {group.items.map((item) => {
                    const globalIdx = filtered.findIndex(
                      (f) => f.id === item.id
                    );
                    const active = globalIdx === safeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setSelectedIndex(globalIdx)}
                        onClick={() => runItem(item)}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors cursor-pointer ${
                          active
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-accent/50"
                        }`}
                      >
                        <span className="shrink-0 text-muted-foreground">
                          {item.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">
                            {item.label}
                          </span>
                          {item.subtitle && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {item.subtitle}
                            </span>
                          )}
                        </span>
                        {item.badge && (
                          <Badge
                            variant="outline"
                            className="shrink-0 font-mono text-[10px] font-normal"
                          >
                            {item.badge}
                          </Badge>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
          <span>Use ↑↓ arrows and Enter to navigate</span>
          <kbd className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px]">
            ESC
          </kbd>
        </div>
      </DialogContent>
    </Dialog>
  );
}
