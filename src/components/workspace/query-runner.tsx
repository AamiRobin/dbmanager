"use client";

import * as React from "react";
import CodeMirror, { Prec, keymap } from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import {
  MariaSQL,
  MySQL,
  PostgreSQL,
  SQLite,
  StandardSQL,
  sql,
} from "@codemirror/lang-sql";
import { oneDark } from "@codemirror/theme-one-dark";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  Clock,
  Download,
  FileJson,
  History,
  Loader2,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  AdapterCapabilities,
  DbEngine,
  ObjectInfo,
  QueryResult,
} from "@/lib/adapters/types";
import type {
  PublicServer,
  QueryHistoryRow,
  SavedSnippetRow,
} from "@/lib/db/schema";
import {
  hasCriticalLintFindings,
  lintQuery,
  type QueryLintFinding,
} from "@/lib/query-linter";

const ENGINE_TEMPLATES: Record<
  DbEngine,
  Array<{ label: string; query: string }>
> = {
  postgres: [
    {
      label: "Table Sizes",
      query:
        "SELECT relname AS table_name, pg_size_pretty(pg_total_relation_size(relid)) AS total_size\nFROM pg_catalog.pg_statio_user_tables\nORDER BY pg_total_relation_size(relid) DESC\nLIMIT 25;",
    },
    {
      label: "Active Connections",
      query:
        "SELECT pid, usename, datname, state, query_start, left(query, 80) AS query\nFROM pg_stat_activity\nWHERE state IS NOT NULL\nORDER BY query_start DESC;",
    },
    {
      label: "Cache Hit Ratio",
      query:
        "SELECT sum(heap_blks_read) AS heap_read, sum(heap_blks_hit) AS heap_hit,\n  round(sum(heap_blks_hit) / NULLIF(sum(heap_blks_hit) + sum(heap_blks_read), 0) * 100, 2) AS hit_ratio_pct\nFROM pg_statio_user_tables;",
    },
  ],
  mariadb: [
    {
      label: "Table Sizes",
      query:
        "SELECT table_name, table_rows, ROUND((data_length + index_length) / 1024 / 1024, 2) AS size_mb\nFROM information_schema.tables\nWHERE table_schema = DATABASE()\nORDER BY size_mb DESC;",
    },
    {
      label: "Process List",
      query: "SHOW FULL PROCESSLIST;",
    },
  ],
  mysql: [
    {
      label: "Table Sizes",
      query:
        "SELECT table_name, table_rows, ROUND((data_length + index_length) / 1024 / 1024, 2) AS size_mb\nFROM information_schema.tables\nWHERE table_schema = DATABASE()\nORDER BY size_mb DESC;",
    },
    {
      label: "Process List",
      query: "SHOW FULL PROCESSLIST;",
    },
  ],
  sqlite: [
    {
      label: "All Tables & DDL",
      query:
        "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY type, name;",
    },
    {
      label: "Foreign Key Integrity Check",
      query: "PRAGMA foreign_key_check;",
    },
    {
      label: "Database Integrity Check",
      query: "PRAGMA integrity_check;",
    },
  ],
  mongodb: [
    {
      label: "Find Recent (limit 50)",
      query: JSON.stringify(
        { collection: "users", operation: "find", filter: {}, limit: 50 },
        null,
        2
      ),
    },
    {
      label: "Count Documents",
      query: JSON.stringify(
        { collection: "users", operation: "countDocuments", filter: {} },
        null,
        2
      ),
    },
  ],
  redis: [
    { label: "Server Info", query: "INFO server" },
    { label: "Memory Usage", query: "INFO memory" },
    { label: "Keyspace Stats", query: "INFO keyspace" },
    { label: "Slowlog Top 10", query: "SLOWLOG GET 10" },
  ],
};

interface QueryTabItem {
  id: string;
  title: string;
  query: string;
}

export interface QueryRunnerProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  selectedDatabase: string;
  selectedObject: ObjectInfo | null;
  objects?: ObjectInfo[];
}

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

function getDefaultQueryTemplate(
  engine: DbEngine,
  capabilities: AdapterCapabilities,
  selectedObject: ObjectInfo | null
): string {
  if (capabilities.queryLanguage === "json") {
    const col = selectedObject?.name || "users";
    return JSON.stringify(
      {
        collection: col,
        operation: "find",
        filter: {},
        limit: 50,
      },
      null,
      2
    );
  }
  if (capabilities.queryLanguage === "redis") {
    if (selectedObject && selectedObject.name !== "*") {
      return `GET "${selectedObject.name}"`;
    }
    return "PING";
  }
  if (selectedObject) {
    if (engine === "postgres" || engine === "sqlite") {
      const schemaPrefix =
        selectedObject.schema && selectedObject.schema !== "public"
          ? `"${selectedObject.schema}".`
          : "";
      return `SELECT * FROM ${schemaPrefix}"${selectedObject.name}" LIMIT 100;`;
    }
    return `SELECT * FROM \`${selectedObject.name}\` LIMIT 100;`;
  }
  return "SELECT 1 AS ok;";
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  let str =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function formatTimestamp(ms: number): string {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

export function QueryRunner({
  server,
  capabilities,
  selectedDatabase,
  selectedObject,
  objects = [],
}: QueryRunnerProps) {
  const isDark = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  const [tabs, setTabs] = React.useState<QueryTabItem[]>(() => [
    {
      id: "tab-1",
      title: "Query 1",
      query: getDefaultQueryTemplate(
        server.engine,
        capabilities,
        selectedObject
      ),
    },
  ]);
  const tabSeqRef = React.useRef(1);
  const [activeTabId, setActiveTabId] = React.useState("tab-1");
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const queryText = activeTab?.query ?? "";

  const setQueryText = React.useCallback(
    (next: string) => {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTabId ? { ...t, query: next } : t))
      );
    },
    [activeTabId]
  );

  const [pendingCriticalQuery, setPendingCriticalQuery] = React.useState<{
    query: string;
    findings: QueryLintFinding[];
  } | null>(null);

  const lintFindings = React.useMemo(
    () => lintQuery(server.engine, queryText),
    [queryText, server.engine]
  );
  const [limit, setLimit] = React.useState("100");
  const [timeoutMs, setTimeoutMs] = React.useState("15000");

  const [running, setRunning] = React.useState(false);
  const runningRef = React.useRef(false);
  const querySeqRef = React.useRef(0);
  const queryAbortRef = React.useRef<AbortController | null>(null);
  const [queryError, setQueryError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<QueryResult | null>(null);

  // Clear stale query results when switching databases (React recommended prop-change sync)
  const [prevDatabase, setPrevDatabase] = React.useState(selectedDatabase);
  if (prevDatabase !== selectedDatabase) {
    setPrevDatabase(selectedDatabase);
    setResult(null);
    setQueryError(null);
  }

  React.useEffect(() => {
    return () => {
      queryAbortRef.current?.abort();
      querySeqRef.current += 1;
    };
  }, [selectedDatabase]);

  // History & Snippets
  const [historyItems, setHistoryItems] = React.useState<QueryHistoryRow[]>(
    []
  );
  const [loadingHistory, setLoadingHistory] = React.useState(false);
  const [snippets, setSnippets] = React.useState<SavedSnippetRow[]>([]);
  const [loadingSnippets, setLoadingSnippets] = React.useState(false);

  // Save Snippet dialog
  const [snippetDialogOpen, setSnippetDialogOpen] = React.useState(false);
  const [snippetTitle, setSnippetTitle] = React.useState("");
  const [snippetDescription, setSnippetDescription] = React.useState("");
  const [savingSnippet, setSavingSnippet] = React.useState(false);
  const [snippetError, setSnippetError] = React.useState<string | null>(null);

  const loadHistory = React.useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch(`/api/history?serverId=${server.id}&limit=50`);
      const body = (await res.json().catch(() => ({}))) as {
        history?: QueryHistoryRow[];
      };
      if (res.ok && Array.isArray(body.history)) {
        setHistoryItems(body.history);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingHistory(false);
    }
  }, [server.id]);

  const loadSnippets = React.useCallback(async () => {
    setLoadingSnippets(true);
    try {
      const params = new URLSearchParams({
        serverId: server.id,
        engine: server.engine,
      });
      const res = await fetch(`/api/snippets?${params.toString()}`);
      const body = (await res.json().catch(() => ({}))) as {
        snippets?: SavedSnippetRow[];
      };
      if (res.ok && Array.isArray(body.snippets)) {
        setSnippets(body.snippets);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingSnippets(false);
    }
  }, [server.engine, server.id]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistory();
      void loadSnippets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory, loadSnippets]);

  const executeQueryDirect = React.useCallback(
    async (targetSql: string) => {
      if (!targetSql.trim() || runningRef.current) {
        return;
      }

      runningRef.current = true;
      setRunning(true);
      setQueryError(null);
      queryAbortRef.current?.abort();
      const controller = new AbortController();
      queryAbortRef.current = controller;
      const seq = ++querySeqRef.current;

      try {
        const res = await fetch(`/api/servers/${server.id}/query`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            database: selectedDatabase || undefined,
            query: targetSql,
            limit: Number(limit),
            timeoutMs: Number(timeoutMs),
          }),
        });
        if (controller.signal.aborted || seq !== querySeqRef.current) {
          return;
        }
        const body = (await res.json().catch(() => ({}))) as
          | (QueryResult & { error?: string; result?: QueryResult })
          | { error?: string; result?: QueryResult };

        const resolvedResult =
          "result" in body && body.result
            ? body.result
            : "rows" in body && Array.isArray(body.rows)
            ? (body as QueryResult)
            : null;

        if (controller.signal.aborted || seq !== querySeqRef.current) {
          return;
        }
        if (!res.ok || !resolvedResult) {
          setQueryError(
            ("error" in body ? body.error : undefined) ??
              "Query execution failed"
          );
          setResult(null);
        } else {
          setResult(resolvedResult);
        }
        await loadHistory();
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setQueryError("Network error while executing query");
      } finally {
        if (seq === querySeqRef.current) {
          runningRef.current = false;
          setRunning(false);
        }
      }
    },
    [limit, loadHistory, selectedDatabase, server.id, timeoutMs]
  );

  const handleRunQuery = React.useCallback(
    async (overrideQuery?: string) => {
      const targetSql = overrideQuery ?? queryText;
      if (!targetSql.trim() || runningRef.current) {
        return;
      }

      const findings = lintQuery(server.engine, targetSql);
      if (hasCriticalLintFindings(findings)) {
        setPendingCriticalQuery({ query: targetSql, findings });
        return;
      }

      await executeQueryDirect(targetSql);
    },
    [executeQueryDirect, queryText, server.engine]
  );

  function handleExplainQuery() {
    const trimmed = queryText.trim();
    if (!trimmed) return;
    const prefix =
      server.engine === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
    const explainSql = /^EXPLAIN\b/i.test(trimmed)
      ? trimmed
      : `${prefix}${trimmed}`;
    void handleRunQuery(explainSql);
  }

  React.useEffect(() => {
    function onRunShortcut() {
      void handleRunQuery();
    }
    window.addEventListener("dbm-run-query", onRunShortcut);
    return () => window.removeEventListener("dbm-run-query", onRunShortcut);
  }, [handleRunQuery]);

  const editorExtensions = React.useMemo(() => {
    const shortcutExt = Prec.highest(
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            window.dispatchEvent(new CustomEvent("dbm-run-query"));
            return true;
          },
        },
      ])
    );

    if (capabilities.queryLanguage === "json") {
      return [json(), shortcutExt];
    }

    if (capabilities.queryLanguage === "sql") {
      const dialect =
        server.engine === "postgres"
          ? PostgreSQL
          : server.engine === "mariadb"
          ? MariaSQL
          : server.engine === "mysql"
          ? MySQL
          : server.engine === "sqlite"
          ? SQLite
          : StandardSQL;

      const schemaMap: Record<string, string[]> = {};
      for (const obj of objects) {
        schemaMap[obj.name] = [];
        if (obj.schema) {
          schemaMap[`${obj.schema}.${obj.name}`] = [];
        }
      }

      return [
        sql({
          dialect,
          schema: Object.keys(schemaMap).length > 0 ? schemaMap : undefined,
        }),
        shortcutExt,
      ];
    }

    return [shortcutExt];
  }, [capabilities.queryLanguage, objects, server.engine]);

  function handleExportCsv() {
    if (!result || result.columns.length === 0) return;
    const header = result.columns.map(escapeCsvCell).join(",");
    const lines = result.rows.map((row) =>
      result.columns.map((col) => escapeCsvCell(row[col])).join(",")
    );
    const csvContent = [header, ...lines].join("\r\n");
    triggerFileDownload(
      csvContent,
      `${server.name.replace(/[^a-zA-Z0-9_-]/g, "_")}_query.csv`,
      "text/csv;charset=utf-8;"
    );
    toast.success("Exported CSV");
  }

  function handleExportJson() {
    if (!result) return;
    const jsonContent = JSON.stringify(result.rows, null, 2);
    triggerFileDownload(
      jsonContent,
      `${server.name.replace(/[^a-zA-Z0-9_-]/g, "_")}_query.json`,
      "application/json;charset=utf-8;"
    );
    toast.success("Exported JSON");
  }

  async function handleSaveSnippet(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!snippetTitle.trim() || !queryText.trim()) return;

    setSavingSnippet(true);
    setSnippetError(null);
    try {
      const res = await fetch("/api/snippets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: server.id,
          engine: server.engine,
          title: snippetTitle.trim(),
          description: snippetDescription.trim() || null,
          queryText,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSnippetError(body.error ?? "Failed to save snippet");
        return;
      }
      setSnippetDialogOpen(false);
      setSnippetTitle("");
      setSnippetDescription("");
      toast.success("Snippet saved");
      await loadSnippets();
    } catch {
      setSnippetError("Network error saving snippet");
    } finally {
      setSavingSnippet(false);
    }
  }

  async function handleDeleteSnippet(id: string) {
    try {
      const res = await fetch(`/api/snippets?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setSnippets((prev) => prev.filter((s) => s.id !== id));
        toast.success("Snippet deleted");
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(body.error ?? "Failed to delete snippet");
      }
    } catch {
      toast.error("Network error deleting snippet");
    }
  }

  async function handleClearHistory() {
    try {
      const res = await fetch(
        `/api/history?serverId=${encodeURIComponent(server.id)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        setHistoryItems([]);
        toast.success("Query history cleared");
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(body.error ?? "Failed to clear query history");
      }
    } catch {
      toast.error("Network error clearing history");
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      {/* Multi-Tab Scratchpad Bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-b pb-2">
        {tabs.map((tab) => {
          const isCurrent = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`group flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                isCurrent
                  ? "border-border bg-accent font-medium text-accent-foreground"
                  : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTabId(tab.id)}
                className="cursor-pointer"
              >
                {tab.title}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={() => {
                    const nextTabs = tabs.filter((t) => t.id !== tab.id);
                    setTabs(nextTabs);
                    if (isCurrent && nextTabs[0]) {
                      setActiveTabId(nextTabs[0].id);
                    }
                  }}
                  className="ml-0.5 rounded p-0.5 opacity-60 hover:bg-background hover:opacity-100 cursor-pointer"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          );
        })}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          onClick={() => {
            tabSeqRef.current += 1;
            const nextNum = tabSeqRef.current;
            const nextId = `tab-${nextNum}-${Date.now()}`;
            setTabs((prev) => [
              ...prev,
              {
                id: nextId,
                title: `Query ${nextNum}`,
                query: "",
              },
            ]);
            setActiveTabId(nextId);
          }}
        >
          <Plus className="size-3.5" />
          New Tab
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="uppercase">
            {capabilities.queryLanguage}
          </Badge>
          {selectedDatabase && (
            <Badge variant="secondary" className="font-mono text-xs">
              DB: {capabilities.supportsKeyValue ? `DB ${selectedDatabase}` : selectedDatabase}
            </Badge>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs">
                <Wand2 className="size-3.5" />
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(ENGINE_TEMPLATES[server.engine] ?? []).map((tpl) => (
                <DropdownMenuItem
                  key={tpl.label}
                  onClick={() => setQueryText(tpl.query)}
                >
                  {tpl.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="hidden xl:inline text-xs text-muted-foreground">
            Press <kbd className="rounded border bg-muted px-1 py-0.5 font-mono text-[10px]">Cmd/Ctrl+Enter</kbd> to run
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={limit} onValueChange={setLimit}>
            <SelectTrigger size="sm" className="w-[118px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="100">Limit 100</SelectItem>
              <SelectItem value="250">Limit 250</SelectItem>
              <SelectItem value="500">Limit 500</SelectItem>
              <SelectItem value="1000">Limit 1000</SelectItem>
            </SelectContent>
          </Select>

          <Select value={timeoutMs} onValueChange={setTimeoutMs}>
            <SelectTrigger size="sm" className="w-[128px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="5000">5s timeout</SelectItem>
              <SelectItem value="15000">15s timeout</SelectItem>
              <SelectItem value="30000">30s timeout</SelectItem>
              <SelectItem value="60000">60s timeout</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setSnippetError(null);
              setSnippetDialogOpen(true);
            }}
            disabled={!queryText.trim()}
          >
            <BookmarkPlus className="size-3.5" />
            Save Snippet
          </Button>

          {capabilities.queryLanguage === "sql" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExplainQuery}
              disabled={running || !queryText.trim()}
              title="Run EXPLAIN plan for this SQL query"
            >
              <Sparkles className="size-3.5" />
              Explain
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            onClick={() => void handleRunQuery()}
            disabled={running || !queryText.trim()}
          >
            {running ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                Running...
              </>
            ) : (
              <>
                <Play className="size-3.5" />
                Run Query
              </>
            )}
          </Button>
        </div>
      </div>

      <div
        className="overflow-hidden rounded-lg border bg-card shadow-xs"
        onKeyDown={(e) => {
          if (e.defaultPrevented) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleRunQuery();
          }
        }}
      >
        <CodeMirror
          value={queryText}
          height="200px"
          theme={isDark ? oneDark : "light"}
          extensions={editorExtensions}
          onChange={(val) => setQueryText(val)}
          placeholder={
            capabilities.queryLanguage === "json"
              ? '{"collection": "users", "operation": "find", "filter": {}}'
              : capabilities.queryLanguage === "redis"
              ? 'GET mykey  or  HGETALL user:1'
              : "SELECT * FROM ..."
          }
        />
      </div>

      {lintFindings.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <ShieldAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="font-medium">
            Safety Linter: {lintFindings[0].title}
          </span>
          <span className="opacity-85">— {lintFindings[0].message}</span>
        </div>
      )}

      {queryError && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {queryError}
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="gap-1">
                <Clock className="size-3" />
                {result.executionTimeMs} ms
              </Badge>
              <Badge variant="outline">
                {result.rowCount} row{result.rowCount === 1 ? "" : "s"}
              </Badge>
              {result.commandType && (
                <Badge variant="outline" className="font-mono text-[10px]">
                  {result.commandType}
                </Badge>
              )}
              {result.truncated && (
                <Badge
                  variant="outline"
                  className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                >
                  <AlertTriangle className="size-3" />
                  Truncated to {result.rowCount} rows
                </Badge>
              )}
            </div>

            {result.rows.length > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportCsv}
                >
                  <Download className="size-3.5" />
                  Export CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportJson}
                >
                  <FileJson className="size-3.5" />
                  Export JSON
                </Button>
              </div>
            )}
          </div>

          {result.message && (
            <div className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">
              {result.message}
            </div>
          )}

          {result.columns.length > 0 && (
            <div className="max-h-[340px] overflow-auto rounded-lg border bg-card shadow-xs">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    {result.columns.map((col, colIdx) => (
                      <TableHead key={`${col}-${colIdx}`} className="font-mono text-xs">
                        {col}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.rows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={result.columns.length}
                        className="h-16 text-center text-xs text-muted-foreground"
                      >
                        Query returned 0 rows.
                      </TableCell>
                    </TableRow>
                  ) : (
                    result.rows.map((row, idx) => (
                      <TableRow key={idx}>
                        {result.columns.map((col, colIdx) => {
                          const val = row[col];
                          if (val === null) {
                            return (
                              <TableCell key={`${col}-${colIdx}`}>
                                <Badge
                                  variant="outline"
                                  className="h-4 px-1 font-mono text-[10px] text-muted-foreground"
                                >
                                  NULL
                                </Badge>
                              </TableCell>
                            );
                          }
                          const str =
                            typeof val === "object"
                              ? JSON.stringify(val)
                              : String(val ?? "");
                          return (
                            <TableCell
                              key={`${col}-${colIdx}`}
                              className="max-w-[300px] truncate font-mono text-xs"
                              title={str}
                            >
                              {str}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      <Tabs defaultValue="snippets" className="pt-2">
        <div className="flex items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="snippets">
              <Bookmark className="size-3.5" />
              Saved Snippets ({snippets.length})
            </TabsTrigger>
            <TabsTrigger value="history">
              <History className="size-3.5" />
              Query History ({historyItems.length})
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="snippets" className="rounded-md border p-3">
          {loadingSnippets ? (
            <p className="text-xs text-muted-foreground">Loading snippets...</p>
          ) : snippets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No saved snippets yet. Click &ldquo;Save Snippet&rdquo; above to
              bookmark reusable queries.
            </p>
          ) : (
            <ScrollArea className="max-h-48">
              <div className="space-y-2">
                {snippets.map((snippet) => (
                    <div
                      key={snippet.id}
                      className="flex min-w-0 items-start justify-between gap-2 rounded-md border bg-muted/20 p-2.5 text-xs transition-colors hover:bg-muted/40"
                    >
                      <button
                        type="button"
                        onClick={() => setQueryText(snippet.queryText)}
                        className="min-w-0 flex-1 overflow-hidden text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 font-medium">
                          <span className="truncate">{snippet.title}</span>
                          <Badge
                            variant="outline"
                            className="h-4 shrink-0 px-1 text-[10px] uppercase"
                          >
                            {snippet.engine}
                          </Badge>
                        </div>
                        {snippet.description && (
                          <p className="truncate text-[11px] text-muted-foreground">
                            {snippet.description}
                          </p>
                        )}
                        <pre className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                          {snippet.queryText.replace(/\s+/g, " ")}
                        </pre>
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete snippet ${snippet.title}`}
                        className="size-7 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => void handleDeleteSnippet(snippet.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </TabsContent>

        <TabsContent value="history" className="rounded-md border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              Recent executions for {server.name}
            </span>
            {historyItems.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-destructive hover:text-destructive"
                onClick={() => void handleClearHistory()}
              >
                Clear History
              </Button>
            )}
          </div>
          {loadingHistory ? (
            <p className="text-xs text-muted-foreground">Loading history...</p>
          ) : historyItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No query executions recorded yet.
            </p>
          ) : (
            <ScrollArea className="max-h-48">
              <div className="space-y-2">
                {historyItems.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setQueryText(entry.queryText)}
                    className="flex w-full flex-col gap-1 rounded-md border bg-muted/20 p-2 text-left text-xs hover:bg-accent/50 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            entry.status === "success"
                              ? "secondary"
                              : "destructive"
                          }
                          className="h-4 px-1 text-[10px]"
                        >
                          {entry.status}
                        </Badge>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {entry.databaseName}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          · {entry.durationMs}ms
                        </span>
                        {entry.rowCount !== null && (
                          <span className="text-[11px] text-muted-foreground">
                            · {entry.rowCount} rows
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {formatTimestamp(entry.executedAt)}
                      </span>
                    </div>
                    <pre className="truncate font-mono text-[11px]">
                      {entry.queryText}
                    </pre>
                    {entry.errorMessage && (
                      <p className="truncate text-[11px] text-destructive">
                        {entry.errorMessage}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            </ScrollArea>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={snippetDialogOpen} onOpenChange={setSnippetDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save Query Snippet</DialogTitle>
            <DialogDescription>
              Bookmark the current query for quick reuse on this server or{" "}
              {server.engine} engines.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveSnippet} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="snippet-title">Title</Label>
              <Input
                id="snippet-title"
                required
                value={snippetTitle}
                onChange={(e) => setSnippetTitle(e.target.value)}
                placeholder="Active users count"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="snippet-desc">Description (optional)</Label>
              <Textarea
                id="snippet-desc"
                rows={2}
                value={snippetDescription}
                onChange={(e) => setSnippetDescription(e.target.value)}
                placeholder="Optional notes..."
              />
            </div>
            {snippetError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {snippetError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSnippetDialogOpen(false)}
                disabled={savingSnippet}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingSnippet}>
                {savingSnippet ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Snippet"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={pendingCriticalQuery !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCriticalQuery(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="size-5" />
              Destructive Query Detected
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  The pre-flight safety linter flagged potentially destructive
                  statement(s) on{" "}
                  <strong className="text-foreground">{server.name}</strong>:
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-foreground">
                  {pendingCriticalQuery?.findings.map((f) => (
                    <li key={f.code}>
                      <strong>{f.title}:</strong> {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {!server.readOnly && (
              <AlertDialogAction
                className="bg-destructive text-white hover:bg-destructive/90"
                onClick={() => {
                  const target = pendingCriticalQuery?.query;
                  setPendingCriticalQuery(null);
                  if (target) {
                    void executeQueryDirect(target);
                  }
                }}
              >
                Run Anyway
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
