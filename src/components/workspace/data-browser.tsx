"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Braces,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Key,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import { ImportDataDialog } from "@/components/workspace/import-data-dialog";
import type {
  AdapterCapabilities,
  BrowseDataResult,
  ColumnSchema,
  ObjectInfo,
  ObjectSchema,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

export interface DataBrowserProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  selectedDatabase: string;
  selectedObject: ObjectInfo | null;
  onRefreshObjects?: () => void;
}

function formatCellValue(value: unknown): string {
  if (value === null) return "NULL";
  if (value === undefined) return "";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function formatTtl(ttl: unknown): string {
  const num = typeof ttl === "number" ? ttl : Number(ttl);
  if (!Number.isFinite(num)) return "—";
  if (num === -1) return "No expiry (-1)";
  if (num === -2) return "Expired / missing";
  if (num < 60) return `${num}s`;
  if (num < 3600) return `${Math.floor(num / 60)}m ${num % 60}s`;
  return `${Math.floor(num / 3600)}h ${Math.floor((num % 3600) / 60)}m`;
}

function tryFormatJson(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const EMPTY_SORTING: SortingState = [];
const DEFAULT_CURSOR_STACK = ["0"];

interface TargetBrowseState {
  key: string;
  page: number;
  sorting: SortingState;
  filterInput: string;
  appliedFilter: string;
  cursorStack: string[];
  currentCursor: string;
  inspectedRow: Record<string, unknown> | null;
}

export function DataBrowser({
  server,
  capabilities,
  selectedDatabase,
  selectedObject,
  onRefreshObjects,
}: DataBrowserProps) {
  const targetKey = `${selectedDatabase}\0${selectedObject?.schema ?? ""}\0${
    selectedObject?.name ?? ""
  }`;
  const [limit, setLimit] = React.useState(100);
  const [browseState, setBrowseState] = React.useState<TargetBrowseState>(() => ({
    key: targetKey,
    page: 1,
    sorting: EMPTY_SORTING,
    filterInput: "",
    appliedFilter: "",
    cursorStack: DEFAULT_CURSOR_STACK,
    currentCursor: "0",
    inspectedRow: null,
  }));

  const isSameTarget = browseState.key === targetKey;
  const page = isSameTarget ? browseState.page : 1;
  const sorting = isSameTarget ? browseState.sorting : EMPTY_SORTING;
  const filterInput = isSameTarget ? browseState.filterInput : "";
  const appliedFilter = isSameTarget ? browseState.appliedFilter : "";
  const cursorStack = isSameTarget
    ? browseState.cursorStack
    : DEFAULT_CURSOR_STACK;
  const currentCursor = isSameTarget ? browseState.currentCursor : "0";
  const inspectedRow = isSameTarget ? browseState.inspectedRow : null;

  const updateTargetState = React.useCallback(
    (updater: (current: TargetBrowseState) => Partial<TargetBrowseState>) => {
      setBrowseState((prev) => {
        const base: TargetBrowseState =
          prev.key === targetKey
            ? prev
            : {
                key: targetKey,
                page: 1,
                sorting: EMPTY_SORTING,
                filterInput: "",
                appliedFilter: "",
                cursorStack: DEFAULT_CURSOR_STACK,
                currentCursor: "0",
                inspectedRow: null,
              };
        return {
          ...base,
          ...updater(base),
          key: targetKey,
        };
      });
    },
    [targetKey]
  );

  const setPage = React.useCallback(
    (next: React.SetStateAction<number>) => {
      updateTargetState((curr) => ({
        page: typeof next === "function" ? next(curr.page) : next,
      }));
    },
    [updateTargetState]
  );

  const setSorting = React.useCallback(
    (next: React.SetStateAction<SortingState>) => {
      updateTargetState((curr) => ({
        sorting: typeof next === "function" ? next(curr.sorting) : next,
      }));
    },
    [updateTargetState]
  );

  const setFilterInput = React.useCallback(
    (value: string) => {
      updateTargetState(() => ({ filterInput: value }));
    },
    [updateTargetState]
  );

  const setAppliedFilter = React.useCallback(
    (value: string) => {
      updateTargetState(() => ({ appliedFilter: value }));
    },
    [updateTargetState]
  );

  const setCursorStack = React.useCallback(
    (next: React.SetStateAction<string[]>) => {
      updateTargetState((curr) => ({
        cursorStack:
          typeof next === "function" ? next(curr.cursorStack) : next,
      }));
    },
    [updateTargetState]
  );

  const setCurrentCursor = React.useCallback(
    (value: string) => {
      updateTargetState(() => ({ currentCursor: value }));
    },
    [updateTargetState]
  );

  const setInspectedRow = React.useCallback(
    (row: Record<string, unknown> | null) => {
      updateTargetState(() => ({ inspectedRow: row }));
    },
    [updateTargetState]
  );

  const [dataResult, setDataResult] = React.useState<BrowseDataResult | null>(
    null
  );
  const [schemaInfo, setSchemaInfo] = React.useState<ObjectSchema | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const requestSeqRef = React.useRef(0);

  const [viewMode, setViewMode] = React.useState<"table" | "json">("table");
  const [importOpen, setImportOpen] = React.useState(false);

  // Sheet drawer state for Insert / Edit
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [drawerMode, setDrawerMode] = React.useState<"insert" | "edit">(
    "insert"
  );
  const [editingRow, setEditingRow] = React.useState<Record<
    string,
    unknown
  > | null>(null);
  const [sqlFieldValues, setSqlFieldValues] = React.useState<
    Record<string, string>
  >({});
  const [sqlNullFields, setSqlNullFields] = React.useState<
    Record<string, boolean>
  >({});
  const [jsonEditorText, setJsonEditorText] = React.useState("{}");
  const [redisKeyInput, setRedisKeyInput] = React.useState("");
  const [redisTypeInput, setRedisTypeInput] = React.useState<"string" | "hash">(
    "string"
  );
  const [redisTtlInput, setRedisTtlInput] = React.useState("");
  const [redisValueInput, setRedisValueInput] = React.useState("");
  const [drawerSubmitting, setDrawerSubmitting] = React.useState(false);
  const [drawerError, setDrawerError] = React.useState<string | null>(null);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = React.useState<{
    confirmTargetName: string;
    objectNameForApi: string;
    primaryKey: Record<string, unknown>;
    label: string;
  } | null>(null);

  // Fetch schema for SQL engines (capabilities.supportsStructure)
  React.useEffect(() => {
    if (!capabilities.supportsStructure || !selectedObject) {
      return;
    }

    const controller = new AbortController();
    const objectName = selectedObject.name;
    const objectSchema = selectedObject.schema;

    async function loadSchema() {
      try {
        const params = new URLSearchParams();
        if (selectedDatabase) params.set("database", selectedDatabase);
        if (objectSchema) params.set("schema", objectSchema);
        params.set("object", objectName);

        const res = await fetch(
          `/api/servers/${server.id}/schema?${params.toString()}`,
          { signal: controller.signal }
        );
        const data = (await res.json().catch(() => ({}))) as {
          schema?: ObjectSchema;
        };
        if (!controller.signal.aborted && res.ok && data.schema) {
          setSchemaInfo(data.schema);
        }
      } catch {
        // Non-fatal or aborted; data grid still renders
      }
    }

    const timer = window.setTimeout(() => {
      setSchemaInfo(null);
      void loadSchema();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    capabilities.supportsStructure,
    selectedDatabase,
    selectedObject,
    server.id,
  ]);

  const lastTargetKeyRef = React.useRef<string>("");

  const fetchData = React.useCallback(async () => {
    abortControllerRef.current?.abort();

    if (!selectedObject) {
      requestSeqRef.current += 1;
      abortControllerRef.current = null;
      lastTargetKeyRef.current = "";
      setDataResult(null);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    const targetKey = `${server.id}:${selectedDatabase ?? ""}:${selectedObject.schema ?? ""}:${selectedObject.name}`;
    if (lastTargetKeyRef.current !== targetKey) {
      lastTargetKeyRef.current = targetKey;
      setDataResult(null);
    }

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (selectedDatabase) params.set("database", selectedDatabase);
      if (selectedObject.schema) params.set("schema", selectedObject.schema);
      params.set("objectName", selectedObject.name);
      params.set("page", String(page));
      params.set("limit", String(limit));

      if (sorting[0]) {
        params.set("sortBy", sorting[0].id);
        params.set("sortDir", sorting[0].desc ? "desc" : "asc");
      }

      if (capabilities.supportsKeyValue) {
        if (appliedFilter.trim()) {
          params.set("prefix", appliedFilter.trim());
        }
        if (currentCursor && currentCursor !== "0") {
          params.set("cursor", currentCursor);
        }
      } else if (appliedFilter.trim()) {
        params.set("filter", appliedFilter.trim());
      }

      const res = await fetch(
        `/api/servers/${server.id}/data?${params.toString()}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted || seq !== requestSeqRef.current) {
        return;
      }

      const body = (await res.json().catch(() => ({}))) as
        | (BrowseDataResult & { error?: string; data?: BrowseDataResult })
        | { error?: string; data?: BrowseDataResult };

      if (controller.signal.aborted || seq !== requestSeqRef.current) {
        return;
      }

      const resolvedData =
        "data" in body && body.data
          ? body.data
          : "rows" in body && Array.isArray(body.rows)
          ? (body as BrowseDataResult)
          : null;

      if (!res.ok || !resolvedData) {
        setError(
          ("error" in body ? body.error : undefined) ?? "Failed to load data"
        );
        setDataResult(null);
        return;
      }

      setDataResult(resolvedData);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError") ||
        seq !== requestSeqRef.current
      ) {
        return;
      }
      setError("Network error while loading data");
      setDataResult(null);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    appliedFilter,
    capabilities.supportsKeyValue,
    currentCursor,
    limit,
    page,
    selectedDatabase,
    selectedObject,
    server.id,
    sorting,
  ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchData();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [fetchData]);

  const getPrimaryKeyForRow = React.useCallback(
    (row: Record<string, unknown>): Record<string, unknown> | null => {
      if (capabilities.supportsKeyValue) {
        if (typeof row.key === "string" && row.key.length > 0) {
          return { key: row.key };
        }
        if (selectedObject && selectedObject.name !== "*") {
          return { key: selectedObject.name };
        }
        return null;
      }

      if (capabilities.queryLanguage === "json") {
        if ("_id" in row && row._id !== undefined) {
          return { _id: row._id };
        }
        return null;
      }

      const pkCols = schemaInfo?.primaryKeyColumns ?? [];
      if (pkCols.length === 0) {
        return null;
      }
      const pk: Record<string, unknown> = {};
      for (const col of pkCols) {
        if (!(col in row)) {
          return null;
        }
        pk[col] = row[col];
      }
      return pk;
    },
    [
      capabilities.queryLanguage,
      capabilities.supportsKeyValue,
      schemaInfo?.primaryKeyColumns,
      selectedObject,
    ]
  );

  function openInsertDrawer() {
    setDrawerMode("insert");
    setEditingRow(null);
    setDrawerError(null);

    if (capabilities.supportsKeyValue) {
      setRedisKeyInput(
        selectedObject && selectedObject.name !== "*"
          ? selectedObject.name
          : ""
      );
      setRedisTypeInput("string");
      setRedisTtlInput("");
      setRedisValueInput("");
    } else if (capabilities.queryLanguage === "json") {
      setJsonEditorText("{\n  \n}");
    } else {
      const cols = schemaInfo?.columns ?? [];
      const vals: Record<string, string> = {};
      const nulls: Record<string, boolean> = {};
      for (const col of cols) {
        vals[col.name] = "";
        nulls[col.name] = false;
      }
      setSqlFieldValues(vals);
      setSqlNullFields(nulls);
    }

    setDrawerOpen(true);
  }

  const openEditDrawer = React.useCallback(
    (row: Record<string, unknown>) => {
      if (server.readOnly) {
        toast.error("Read-Only Safe Mode is enabled on this server");
        return;
      }
      if (capabilities.supportsKeyValue) {
        const rawType = String(row.type ?? "string").toLowerCase();
        if (rawType !== "string" && rawType !== "hash") {
          toast.error(
            `Editing Redis "${rawType}" keys directly is not supported; use the Command Runner to avoid overwriting data.`
          );
          return;
        }
      }

      setDrawerMode("edit");
      setEditingRow(row);
      setDrawerError(null);

      if (capabilities.supportsKeyValue) {
        const keyStr = String(row.key ?? selectedObject?.name ?? "");
        const typeStr = String(row.type ?? "string").toLowerCase() === "hash" ? "hash" : "string";
        setRedisKeyInput(keyStr);
        setRedisTypeInput(typeStr);
        setRedisTtlInput(
          typeof row.ttl === "number" && row.ttl > 0 ? String(row.ttl) : ""
        );
        setRedisValueInput(
          typeof row.value === "string"
            ? row.value
            : JSON.stringify(row.value ?? "", null, 2)
        );
      } else if (capabilities.queryLanguage === "json") {
        const editable = { ...row };
        delete editable._id;
        setJsonEditorText(JSON.stringify(editable, null, 2));
      } else {
        const colNames =
          schemaInfo?.columns.map((c) => c.name) ??
          dataResult?.columns ??
          Object.keys(row);
        const vals: Record<string, string> = {};
        const nulls: Record<string, boolean> = {};
        for (const colName of colNames) {
          const val = row[colName];
          if (val === null || val === undefined) {
            vals[colName] = "";
            nulls[colName] = val === null;
          } else if (typeof val === "object") {
            vals[colName] = JSON.stringify(val);
            nulls[colName] = false;
          } else {
            vals[colName] = String(val);
            nulls[colName] = false;
          }
        }
        setSqlFieldValues(vals);
        setSqlNullFields(nulls);
      }

      setDrawerOpen(true);
    },
    [
      capabilities.queryLanguage,
      capabilities.supportsKeyValue,
      dataResult?.columns,
      schemaInfo?.columns,
      selectedObject?.name,
      server.readOnly,
    ]
  );

  function coerceSqlValue(
    raw: string,
    colSchema?: ColumnSchema
  ): unknown {
    const dataType = (colSchema?.dataType ?? "").toLowerCase();
    const trimmed = raw.trim();
    if (/^(smallint|int2|int4|integer|int|serial)$/.test(dataType)) {
      if (trimmed !== "") {
        const num = Number(trimmed);
        if (Number.isSafeInteger(num)) {
          return num;
        }
      }
    } else if (/float|double|real/.test(dataType)) {
      if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
        return Number(trimmed);
      }
    }
    if (/bool/.test(dataType)) {
      if (trimmed.toLowerCase() === "true") return true;
      if (trimmed.toLowerCase() === "false") return false;
    }
    if (/json/.test(dataType)) {
      if (trimmed === "") return raw;
      try {
        return JSON.parse(raw);
      } catch {
        throw new Error(
          `Column "${colSchema?.name ?? "json"}" requires valid JSON`
        );
      }
    }
    return raw;
  }

  async function handleDrawerSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedObject) return;

    setDrawerSubmitting(true);
    setDrawerError(null);

    try {
      if (capabilities.supportsKeyValue) {
        const keyName = redisKeyInput.trim();
        if (!keyName) {
          setDrawerError("Redis key name is required");
          return;
        }
        const ttlNum =
          redisTtlInput.trim() !== "" ? Number(redisTtlInput.trim()) : undefined;
        if (ttlNum !== undefined && (!Number.isFinite(ttlNum) || ttlNum < -1)) {
          setDrawerError("TTL must be a positive number of seconds (or -1)");
          return;
        }

        let valuePayload: unknown = redisValueInput;
        if (redisTypeInput === "hash") {
          try {
            const parsed = JSON.parse(redisValueInput);
            if (
              typeof parsed !== "object" ||
              parsed === null ||
              Array.isArray(parsed)
            ) {
              setDrawerError("Hash value must be a JSON object");
              return;
            }
            valuePayload = parsed;
          } catch {
            setDrawerError("Hash value must be valid JSON");
            return;
          }
        }

        const isEdit = drawerMode === "edit";
        const res = await fetch(`/api/servers/${server.id}/data`, {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isEdit
              ? {
                  database: selectedDatabase,
                  objectName: keyName,
                  primaryKey: { key: keyName },
                  data: {
                    type: redisTypeInput,
                    value: valuePayload,
                    ...(ttlNum !== undefined ? { ttl: ttlNum } : {}),
                  },
                }
              : {
                  database: selectedDatabase,
                  objectName: keyName,
                  data: {
                    key: keyName,
                    type: redisTypeInput,
                    value: valuePayload,
                    ...(ttlNum !== undefined ? { ttl: ttlNum } : {}),
                  },
                }
          ),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setDrawerError(body.error ?? "Failed to save Redis key");
          return;
        }
      } else if (capabilities.queryLanguage === "json") {
        let parsedDoc: unknown;
        try {
          parsedDoc = JSON.parse(jsonEditorText);
        } catch {
          setDrawerError("Document must be valid JSON");
          return;
        }
        if (
          typeof parsedDoc !== "object" ||
          parsedDoc === null ||
          Array.isArray(parsedDoc)
        ) {
          setDrawerError("Document must be a JSON object");
          return;
        }

        const isEdit = drawerMode === "edit";
        const primaryKey =
          isEdit && editingRow ? getPrimaryKeyForRow(editingRow) : null;
        if (isEdit && !primaryKey) {
          setDrawerError("Document is missing _id primary key");
          return;
        }

        const res = await fetch(`/api/servers/${server.id}/data`, {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isEdit
              ? {
                  database: selectedDatabase,
                  objectName: selectedObject.name,
                  primaryKey,
                  data: parsedDoc,
                }
              : {
                  database: selectedDatabase,
                  objectName: selectedObject.name,
                  data: parsedDoc,
                }
          ),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setDrawerError(body.error ?? "Failed to save document");
          return;
        }
      } else {
        const colSchemaMap = new Map(
          (schemaInfo?.columns ?? []).map((c) => [c.name, c])
        );
        const pkSet = new Set(schemaInfo?.primaryKeyColumns ?? []);
        const payloadData: Record<string, unknown> = {};

        for (const [colName, strVal] of Object.entries(sqlFieldValues)) {
          const isNull = Boolean(sqlNullFields[colName]);
          if (drawerMode === "insert") {
            if (isNull) {
              payloadData[colName] = null;
            } else if (strVal !== "") {
              payloadData[colName] = coerceSqlValue(
                strVal,
                colSchemaMap.get(colName)
              );
            }
          } else {
            if (pkSet.has(colName)) {
              continue;
            }
            payloadData[colName] = isNull
              ? null
              : coerceSqlValue(strVal, colSchemaMap.get(colName));
          }
        }

        const isEdit = drawerMode === "edit";
        const primaryKey =
          isEdit && editingRow ? getPrimaryKeyForRow(editingRow) : null;
        if (isEdit && !primaryKey) {
          setDrawerError(
            "Cannot update row: table has no primary key columns"
          );
          return;
        }

        const res = await fetch(`/api/servers/${server.id}/data`, {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isEdit
              ? {
                  database: selectedDatabase,
                  schema: selectedObject.schema,
                  objectName: selectedObject.name,
                  primaryKey,
                  data: payloadData,
                }
              : {
                  database: selectedDatabase,
                  schema: selectedObject.schema,
                  objectName: selectedObject.name,
                  data: payloadData,
                }
          ),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setDrawerError(body.error ?? "Failed to save record");
          return;
        }
      }

      setDrawerOpen(false);
      toast.success(
        drawerMode === "insert" ? "Record saved" : "Record updated"
      );
      await fetchData();
      onRefreshObjects?.();
    } catch (err) {
      const msg =
        err instanceof Error &&
        err.message &&
        !(err instanceof TypeError)
          ? err.message
          : "Network error while saving record";
      setDrawerError(msg);
    } finally {
      setDrawerSubmitting(false);
    }
  }

  const requestDeleteRow = React.useCallback(
    (row: Record<string, unknown>) => {
      if (!selectedObject) return;
      const pk = getPrimaryKeyForRow(row);
      if (!pk) return;

      if (capabilities.supportsKeyValue) {
        const keyName = String(pk.key);
        setDeleteTarget({
          confirmTargetName: keyName,
          objectNameForApi: keyName,
          primaryKey: { key: keyName },
          label: "key name",
        });
        return;
      }

      setDeleteTarget({
        confirmTargetName: selectedObject.name,
        objectNameForApi: selectedObject.name,
        primaryKey: pk,
        label: capabilities.objectLabel.toLowerCase() + " name",
      });
    },
    [
      capabilities.objectLabel,
      capabilities.supportsKeyValue,
      getPrimaryKeyForRow,
      selectedObject,
    ]
  );

  async function handleConfirmDeleteRow() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/servers/${server.id}/data`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        database: selectedDatabase || undefined,
        schema: selectedObject?.schema,
        objectName: deleteTarget.objectNameForApi,
        confirmName: deleteTarget.confirmTargetName,
        primaryKey: deleteTarget.primaryKey,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(body.error ?? "Failed to delete record");
    }
    toast.success("Record deleted");
    await fetchData();
    onRefreshObjects?.();
  }

  const columns = React.useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    const colNames = dataResult?.columns ?? [];
    const baseCols: ColumnDef<Record<string, unknown>>[] = colNames.map(
      (colName) => ({
        id: colName,
        accessorFn: (row) => row[colName],
        header: () => {
          const sorted = sorting.find((s) => s.id === colName);
          const canSort = !capabilities.supportsKeyValue;
          if (!canSort) {
            return <span className="font-mono text-xs">{colName}</span>;
          }
          return (
            <button
              type="button"
              onClick={() => {
                setPage(1);
                setSorting((prev) => {
                  const current = prev.find((s) => s.id === colName);
                  if (!current) return [{ id: colName, desc: false }];
                  if (!current.desc) return [{ id: colName, desc: true }];
                  return [];
                });
              }}
              className="inline-flex items-center gap-1 font-mono text-xs font-medium hover:text-foreground cursor-pointer"
            >
              <span>{colName}</span>
              {sorted ? (
                sorted.desc ? (
                  <ArrowDown className="size-3" />
                ) : (
                  <ArrowUp className="size-3" />
                )
              ) : (
                <ArrowUpDown className="size-3 opacity-40" />
              )}
            </button>
          );
        },
        cell: ({ getValue }) => {
          const val = getValue();
          if (val === null) {
            return (
              <Badge
                variant="outline"
                className="h-4 px-1 font-mono text-[10px] text-muted-foreground"
              >
                NULL
              </Badge>
            );
          }
          if (capabilities.supportsKeyValue && colName === "ttl") {
            return (
              <span className="font-mono text-xs text-muted-foreground">
                {formatTtl(val)}
              </span>
            );
          }
          const formatted = formatCellValue(val);
          return (
            <span
              className="block max-w-[280px] truncate font-mono text-xs"
              title={formatted}
            >
              {formatted}
            </span>
          );
        },
      })
    );

    if (capabilities.supportsRowCrud || capabilities.queryLanguage === "json") {
      baseCols.push({
        id: "__actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const original = row.original;
          const pk = getPrimaryKeyForRow(original);
          return (
            <div className="flex items-center justify-end gap-0.5">
              {capabilities.queryLanguage === "json" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-7"
                  title="Inspect JSON document"
                  aria-label="Inspect JSON document"
                  onClick={() => setInspectedRow(original)}
                >
                  <Eye className="size-3.5" />
                </Button>
              )}
              {capabilities.supportsRowCrud && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    disabled={!pk || server.readOnly}
                    title={
                      server.readOnly
                        ? "Read-Only Safe Mode"
                        : pk
                        ? "Edit record"
                        : "Primary key required for editing"
                    }
                    aria-label="Edit record"
                    onClick={() => openEditDrawer(original)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!pk || server.readOnly}
                    className="size-7 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    title={
                      server.readOnly
                        ? "Read-Only Safe Mode"
                        : pk
                        ? "Delete record"
                        : "Primary key required for deletion"
                    }
                    aria-label="Delete record"
                    onClick={() => requestDeleteRow(original)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </>
              )}
            </div>
          );
        },
      });
    }

    return baseCols;
  }, [
    capabilities.queryLanguage,
    capabilities.supportsKeyValue,
    capabilities.supportsRowCrud,
    dataResult?.columns,
    getPrimaryKeyForRow,
    openEditDrawer,
    requestDeleteRow,
    server.readOnly,
    setInspectedRow,
    setPage,
    setSorting,
    sorting,
  ]);

  const rows = React.useMemo(() => dataResult?.rows ?? [], [dataResult]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    state: {
      sorting,
    },
  });

  if (!selectedObject) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <Table2 className="size-8 opacity-40" />
        <p>
          Select a {capabilities.objectLabel.toLowerCase()} from the sidebar to
          browse records.
        </p>
      </div>
    );
  }

  const totalCount = dataResult?.totalCount;
  const totalPages =
    totalCount !== undefined ? Math.max(1, Math.ceil(totalCount / limit)) : null;

  const isSingleRedisKey =
    capabilities.supportsKeyValue &&
    selectedObject.name !== "*" &&
    rows.length === 1;
  const singleRedisRow = isSingleRedisKey ? rows[0] : null;

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setCursorStack(["0"]);
            setCurrentCursor("0");
            setAppliedFilter(filterInput);
          }}
          className="flex min-w-[240px] flex-1 items-center gap-2 max-w-xl"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={filterInput}
              onChange={(e) => setFilterInput(e.target.value)}
              placeholder={
                capabilities.supportsKeyValue
                  ? "SCAN prefix (e.g. session:*)"
                  : capabilities.queryLanguage === "json"
                  ? 'JSON filter (e.g. {"status": "active"})'
                  : "Quick filter across columns..."
              }
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">
            Filter
          </Button>
          {appliedFilter && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilterInput("");
                setAppliedFilter("");
                setPage(1);
                setCursorStack(["0"]);
                setCurrentCursor("0");
              }}
            >
              Clear
            </Button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2">
          {capabilities.queryLanguage === "json" && (
            <div className="inline-flex rounded-md border p-0.5">
              <Button
                type="button"
                variant={viewMode === "table" ? "secondary" : "ghost"}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setViewMode("table")}
              >
                <Table2 className="size-3.5" />
                Table
              </Button>
              <Button
                type="button"
                variant={viewMode === "json" ? "secondary" : "ghost"}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setViewMode("json")}
              >
                <Braces className="size-3.5" />
                JSON
              </Button>
            </div>
          )}

          <Select
            value={String(limit)}
            onValueChange={(val) => {
              setLimit(Number(val));
              setPage(1);
              setCursorStack(["0"]);
              setCurrentCursor("0");
            }}
          >
            <SelectTrigger size="sm" className="w-[116px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="25">25 rows</SelectItem>
              <SelectItem value="50">50 rows</SelectItem>
              <SelectItem value="100">100 rows</SelectItem>
              <SelectItem value="250">250 rows</SelectItem>
              <SelectItem value="500">500 rows</SelectItem>
              <SelectItem value="1000">1000 rows</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchData()}
            disabled={loading}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>

          {!capabilities.supportsKeyValue && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm">
                  <Download className="size-3.5" />
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {capabilities.supportsSqlQuery && (
                  <DropdownMenuItem asChild>
                    <a
                      href={`/api/servers/${server.id}/export?${new URLSearchParams({
                        ...(selectedDatabase ? { database: selectedDatabase } : {}),
                        ...(selectedObject.schema ? { schema: selectedObject.schema } : {}),
                        object: selectedObject.name,
                        format: "sql",
                      }).toString()}`}
                      download
                    >
                      Table as SQL (.sql)
                    </a>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <a
                    href={`/api/servers/${server.id}/export?${new URLSearchParams({
                      ...(selectedDatabase ? { database: selectedDatabase } : {}),
                      ...(selectedObject.schema ? { schema: selectedObject.schema } : {}),
                      object: selectedObject.name,
                      format: "csv",
                    }).toString()}`}
                    download
                  >
                    Table as CSV (.csv)
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a
                    href={`/api/servers/${server.id}/export?${new URLSearchParams({
                      ...(selectedDatabase ? { database: selectedDatabase } : {}),
                      ...(selectedObject.schema ? { schema: selectedObject.schema } : {}),
                      object: selectedObject.name,
                      format: "json",
                    }).toString()}`}
                    download
                  >
                    Table as JSON (.json)
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <a
                    href={`/api/servers/${server.id}/backup?${new URLSearchParams({
                      ...(selectedDatabase ? { database: selectedDatabase } : {}),
                      format: capabilities.supportsSqlQuery ? "sql" : "json",
                    }).toString()}`}
                    download
                  >
                    Full DB Backup (.{capabilities.supportsSqlQuery ? "sql" : "json"})
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {capabilities.supportsRowCrud && !capabilities.supportsKeyValue && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={server.readOnly}
              title={
                server.readOnly ? "Disabled in Read-Only Safe Mode" : "Import CSV or JSON rows"
              }
              onClick={() => setImportOpen(true)}
            >
              <Upload className="size-3.5" />
              Import
            </Button>
          )}

          {capabilities.supportsRowCrud && (
            <Button
              type="button"
              size="sm"
              disabled={server.readOnly}
              title={
                server.readOnly ? "Disabled in Read-Only Safe Mode" : undefined
              }
              onClick={openInsertDrawer}
            >
              <Plus className="size-3.5" />
              {capabilities.supportsKeyValue
                ? "Set Key"
                : capabilities.queryLanguage === "json"
                ? "Insert Document"
                : "Insert Row"}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" className="font-mono">
          {selectedObject.schema ? `${selectedObject.schema}.` : ""}
          {selectedObject.name}
        </Badge>
        {dataResult && (
          <>
            <Badge variant="secondary">
              {dataResult.executionTimeMs} ms
            </Badge>
            {totalCount !== undefined ? (
              <span>
                {totalCount.toLocaleString()} total{" "}
                {capabilities.supportsKeyValue ? "key(s)" : "row(s)"}
              </span>
            ) : (
              <span>Showing {rows.length} record(s)</span>
            )}
          </>
        )}
        {capabilities.supportsStructure &&
          schemaInfo &&
          schemaInfo.primaryKeyColumns.length === 0 && (
            <Badge variant="outline" className="text-[11px] text-amber-600 dark:text-amber-400">
              Read-only row actions (no primary key defined)
            </Badge>
          )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {loading && !dataResult ? (
        <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <span>Loading data...</span>
        </div>
      ) : singleRedisRow ? (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Key className="size-4 text-primary" />
                <CardTitle className="font-mono text-sm">
                  {String(singleRedisRow.key)}
                </CardTitle>
                <Badge variant="secondary" className="uppercase text-[10px]">
                  {String(singleRedisRow.type ?? "string")}
                </Badge>
                <Badge variant="outline" className="gap-1 text-[10px]">
                  <Clock className="size-3" />
                  TTL: {formatTtl(singleRedisRow.ttl)}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    server.readOnly ||
                    (String(singleRedisRow.type ?? "string").toLowerCase() !== "string" &&
                      String(singleRedisRow.type ?? "string").toLowerCase() !== "hash")
                  }
                  title={
                    server.readOnly
                      ? "Disabled in Read-Only Safe Mode"
                      : String(singleRedisRow.type ?? "string").toLowerCase() !== "string" &&
                        String(singleRedisRow.type ?? "string").toLowerCase() !== "hash"
                      ? `Use Command Runner to edit ${String(singleRedisRow.type)} keys`
                      : "Edit key value or TTL"
                  }
                  onClick={() => openEditDrawer(singleRedisRow)}
                >
                  <Pencil className="size-3.5" />
                  Edit Key
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={server.readOnly}
                  title={
                    server.readOnly
                      ? "Disabled in Read-Only Safe Mode"
                      : "Delete key"
                  }
                  onClick={() => requestDeleteRow(singleRedisRow)}
                >
                  <Trash2 className="size-3.5" />
                  Delete Key
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <pre className="max-h-[420px] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all">
              {tryFormatJson(singleRedisRow.value)}
            </pre>
          </CardContent>
        </Card>
      ) : capabilities.queryLanguage === "json" && viewMode === "json" ? (
        <div className="space-y-3">
          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No documents matched.
            </p>
          ) : (
            rows.map((doc, idx) => {
              const pk = getPrimaryKeyForRow(doc);
              return (
                <Card key={String(doc._id ?? idx)} className="py-3">
                  <CardContent className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        _id: {String(doc._id ?? idx)}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!pk || server.readOnly}
                          title={
                            server.readOnly
                              ? "Disabled in Read-Only Safe Mode"
                              : undefined
                          }
                          onClick={() => openEditDrawer(doc)}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!pk || server.readOnly}
                          title={
                            server.readOnly
                              ? "Disabled in Read-Only Safe Mode"
                              : undefined
                          }
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => requestDeleteRow(doc)}
                        >
                          <Trash2 className="size-3.5" />
                          Delete
                        </Button>
                      </div>
                    </div>
                    <pre className="max-h-72 overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs">
                      {JSON.stringify(doc, null, 2)}
                    </pre>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <Table>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className={
                        header.id === "__actions"
                          ? "sticky right-0 border-l bg-muted/95 px-2 backdrop-blur-xs"
                          : "px-3"
                      }
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={Math.max(1, columns.length)}
                    className="h-24 text-center text-sm text-muted-foreground"
                  >
                    No records found.
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={
                          cell.column.id === "__actions"
                            ? "sticky right-0 border-l bg-card/95 px-2 backdrop-blur-xs"
                            : "px-3 py-2"
                        }
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {inspectedRow && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between py-3">
            <CardTitle className="text-sm font-medium">
              Document JSON Inspector
            </CardTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setInspectedRow(null)}
            >
              Close
            </Button>
          </CardHeader>
          <CardContent>
            <pre className="max-h-72 overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs">
              {JSON.stringify(inspectedRow, null, 2)}
            </pre>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
        {capabilities.supportsKeyValue ? (
          <>
            <span>
              Cursor page {cursorStack.length}
              {dataResult?.nextCursor
                ? ` · next cursor: ${dataResult.nextCursor}`
                : " · end of scan"}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cursorStack.length <= 1 || loading}
                onClick={() => {
                  const nextStack = cursorStack.slice(0, -1);
                  setCursorStack(nextStack);
                  setCurrentCursor(nextStack[nextStack.length - 1] ?? "0");
                }}
              >
                <ChevronLeft className="size-4" />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!dataResult?.nextCursor || loading}
                onClick={() => {
                  if (!dataResult?.nextCursor) return;
                  setCursorStack((prev) => [...prev, dataResult.nextCursor!]);
                  setCurrentCursor(dataResult.nextCursor);
                }}
              >
                Next SCAN
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </>
        ) : (
          <>
            <span>
              Page {page}
              {totalPages ? ` of ${totalPages}` : ""}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="size-4" />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  loading ||
                  (totalPages !== null ? page >= totalPages : rows.length < limit)
                }
                onClick={() => setPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </>
        )}
      </div>

      <Sheet
        open={drawerOpen}
        onOpenChange={(next) => {
          if (!drawerSubmitting) setDrawerOpen(next);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {drawerMode === "insert"
                ? capabilities.supportsKeyValue
                  ? "Set Redis Key"
                  : capabilities.queryLanguage === "json"
                  ? "Insert Document"
                  : `Insert Row into ${selectedObject.name}`
                : capabilities.supportsKeyValue
                ? `Edit Key: ${redisKeyInput}`
                : capabilities.queryLanguage === "json"
                ? `Edit Document in ${selectedObject.name}`
                : `Edit Row in ${selectedObject.name}`}
            </SheetTitle>
            <SheetDescription>
              {capabilities.supportsKeyValue
                ? "Set key value and optional expiration TTL in seconds."
                : capabilities.queryLanguage === "json"
                ? "Enter valid JSON for the document fields."
                : "Leave optional fields blank or mark NULL explicitly."}
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleDrawerSubmit} className="space-y-4 px-4">
            {capabilities.supportsKeyValue ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="redis-key-name">Key Name</Label>
                  <Input
                    id="redis-key-name"
                    value={redisKeyInput}
                    onChange={(e) => setRedisKeyInput(e.target.value)}
                    disabled={drawerMode === "edit" || drawerSubmitting}
                    className="font-mono text-xs"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="redis-key-type">Type</Label>
                    <Select
                      value={redisTypeInput}
                      onValueChange={(val) =>
                        setRedisTypeInput(val as "string" | "hash")
                      }
                    >
                      <SelectTrigger id="redis-key-type" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="string">string</SelectItem>
                        <SelectItem value="hash">hash (JSON object)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="redis-key-ttl">TTL (seconds, optional)</Label>
                    <Input
                      id="redis-key-ttl"
                      type="number"
                      min={-1}
                      value={redisTtlInput}
                      onChange={(e) => setRedisTtlInput(e.target.value)}
                      placeholder="No expiry"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="redis-key-value">Value</Label>
                  <Textarea
                    id="redis-key-value"
                    rows={8}
                    value={redisValueInput}
                    onChange={(e) => setRedisValueInput(e.target.value)}
                    className="font-mono text-xs"
                    placeholder={
                      redisTypeInput === "hash"
                        ? '{"field1": "value1"}'
                        : "Key value..."
                    }
                  />
                </div>
              </>
            ) : capabilities.queryLanguage === "json" ? (
              <div className="space-y-2">
                <Label htmlFor="mongo-doc-json">Document JSON</Label>
                <Textarea
                  id="mongo-doc-json"
                  rows={14}
                  value={jsonEditorText}
                  onChange={(e) => setJsonEditorText(e.target.value)}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
              </div>
            ) : (
              <div className="space-y-3">
                {(schemaInfo?.columns ??
                  (dataResult?.columns ?? []).map((name) => ({
                    name,
                    dataType: "text",
                    nullable: true,
                    isPrimaryKey: false,
                    defaultValue: null,
                  }))
                ).map((col) => {
                  const isPk = col.isPrimaryKey && drawerMode === "edit";
                  const isNull = Boolean(sqlNullFields[col.name]);
                  return (
                    <div key={col.name} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label
                          htmlFor={`field-${col.name}`}
                          className="font-mono text-xs"
                        >
                          {col.name}
                          <span className="ml-1 font-normal text-muted-foreground">
                            ({col.dataType})
                          </span>
                          {col.isPrimaryKey && (
                            <Badge variant="outline" className="ml-1.5 h-4 px-1 text-[10px]">
                              PK
                            </Badge>
                          )}
                        </Label>
                        {!isPk && col.nullable && (
                          <label className="flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={isNull}
                              onChange={(e) =>
                                setSqlNullFields((prev) => ({
                                  ...prev,
                                  [col.name]: e.target.checked,
                                }))
                              }
                            />
                            NULL
                          </label>
                        )}
                      </div>
                      <Input
                        id={`field-${col.name}`}
                        value={isNull ? "" : sqlFieldValues[col.name] ?? ""}
                        onChange={(e) =>
                          setSqlFieldValues((prev) => ({
                            ...prev,
                            [col.name]: e.target.value,
                          }))
                        }
                        disabled={isPk || isNull || drawerSubmitting}
                        placeholder={
                          isNull
                            ? "NULL"
                            : col.defaultValue
                            ? `Default: ${col.defaultValue}`
                            : ""
                        }
                        className="font-mono text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {drawerError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {drawerError}
              </div>
            )}

            <SheetFooter className="px-0 pb-6">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDrawerOpen(false)}
                disabled={drawerSubmitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={drawerSubmitting}>
                {drawerSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : drawerMode === "edit" ? (
                  "Save Changes"
                ) : (
                  "Insert"
                )}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmNameDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={
          capabilities.supportsKeyValue
            ? "Delete Redis Key"
            : "Delete Record"
        }
        description="This action permanently deletes the selected record."
        targetName={deleteTarget?.confirmTargetName ?? ""}
        targetLabel={deleteTarget?.label ?? "target name"}
        confirmLabel="Confirm Delete"
        onConfirm={handleConfirmDeleteRow}
      />

      {!capabilities.supportsKeyValue && (
        <ImportDataDialog
          server={server}
          database={selectedDatabase}
          object={selectedObject}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() => {
            void fetchData();
            onRefreshObjects?.();
          }}
        />
      )}
    </div>
  );
}
