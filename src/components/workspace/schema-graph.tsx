"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  ArrowUpRight,
  Download,
  KeyRound,
  Link2,
  Loader2,
  Maximize2,
  Network,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  AdapterCapabilities,
  ForeignKeySchema,
  ObjectInfo,
  ObjectSchema,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

const NODE_WIDTH = 248;
const HEADER_HEIGHT = 38;
const ROW_HEIGHT = 24;
const FOOTER_PAD = 8;
const COL_GAP = 100;
const ROW_GAP = 44;

interface NodePos {
  x: number;
  y: number;
}

function getNodeKey(schema: string | undefined, name: string): string {
  return schema ? `${schema}.${name}` : name;
}

function getNodeHeight(table: ObjectSchema): number {
  const visibleCols = Math.min(table.columns.length, 16);
  const extra = table.columns.length > 16 ? 1 : 0;
  return HEADER_HEIGHT + Math.max(1, visibleCols + extra) * ROW_HEIGHT + FOOTER_PAD;
}

function computeInitialLayout(
  tables: ObjectSchema[],
  foreignKeys: ForeignKeySchema[]
): Record<string, NodePos> {
  if (tables.length === 0) return {};

  const keySet = new Set(tables.map((t) => getNodeKey(t.schema, t.objectName)));
  const nameToKey = new Map<string, string>();
  for (const t of tables) {
    const k = getNodeKey(t.schema, t.objectName);
    nameToKey.set(k, k);
    nameToKey.set(t.objectName, k);
  }

  // Assign topological column depth so referenced parent tables sit left of child tables
  const parents = new Map<string, Set<string>>();
  for (const k of keySet) parents.set(k, new Set());

  for (const fk of foreignKeys) {
    const fromKey =
      nameToKey.get(getNodeKey(fk.fromSchema, fk.fromTable)) ??
      nameToKey.get(fk.fromTable);
    const toKey =
      nameToKey.get(getNodeKey(fk.toSchema, fk.toTable)) ??
      nameToKey.get(fk.toTable);
    if (fromKey && toKey && fromKey !== toKey) {
      parents.get(fromKey)?.add(toKey);
    }
  }

  const depth = new Map<string, number>();
  function resolveDepth(k: string, visiting = new Set<string>()): number {
    if (depth.has(k)) return depth.get(k)!;
    if (visiting.has(k)) return 0;
    visiting.add(k);
    let maxParent = -1;
    for (const p of parents.get(k) ?? []) {
      maxParent = Math.max(maxParent, resolveDepth(p, visiting));
    }
    const d = maxParent + 1;
    depth.set(k, d);
    return d;
  }

  for (const k of keySet) {
    resolveDepth(k);
  }

  // Group into columns by depth; wrap wide single-depth layers into grid columns
  const layers = new Map<number, ObjectSchema[]>();
  for (const t of tables) {
    const k = getNodeKey(t.schema, t.objectName);
    const d = depth.get(k) ?? 0;
    const arr = layers.get(d) ?? [];
    arr.push(t);
    layers.set(d, arr);
  }

  const positions: Record<string, NodePos> = {};
  const sortedLayers = Array.from(layers.entries()).sort((a, b) => a[0] - b[0]);

  if (sortedLayers.length === 1 && tables.length > 3) {
    // Grid layout when there are no FKs
    const cols = Math.min(3, Math.ceil(Math.sqrt(tables.length)));
    const colY = new Array<number>(cols).fill(48);
    tables.forEach((t, idx) => {
      const col = idx % cols;
      const k = getNodeKey(t.schema, t.objectName);
      positions[k] = {
        x: 48 + col * (NODE_WIDTH + COL_GAP),
        y: colY[col],
      };
      colY[col] += getNodeHeight(t) + ROW_GAP;
    });
    return positions;
  }

  sortedLayers.forEach(([, layerTables], layerIdx) => {
    let curY = 48;
    const x = 48 + layerIdx * (NODE_WIDTH + COL_GAP);
    for (const t of layerTables) {
      const k = getNodeKey(t.schema, t.objectName);
      positions[k] = { x, y: curY };
      curY += getNodeHeight(t) + ROW_GAP;
    }
  });

  return positions;
}

export interface SchemaGraphProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  selectedDatabase: string;
  onJumpToTable?: (obj: ObjectInfo) => void;
}

export function SchemaGraph({
  server,
  capabilities,
  selectedDatabase,
  onJumpToTable,
}: SchemaGraphProps) {
  const [tables, setTables] = React.useState<ObjectSchema[]>([]);
  const [foreignKeys, setForeignKeys] = React.useState<ForeignKeySchema[]>([]);
  const [positions, setPositions] = React.useState<Record<string, NodePos>>({});
  const [selectedTableKey, setSelectedTableKey] = React.useState<string | null>(
    null
  );
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState({ x: 0, y: 0 });
  const svgRef = React.useRef<SVGSVGElement | null>(null);

  const dragRef = React.useRef<
    | {
        kind: "node";
        key: string;
        startX: number;
        startY: number;
        origX: number;
        origY: number;
      }
    | {
        kind: "pan";
        startX: number;
        startY: number;
        origX: number;
        origY: number;
      }
    | null
  >(null);

  const graphAbortRef = React.useRef<AbortController | null>(null);

  const loadGraph = React.useCallback(async () => {
    if (!capabilities.supportsStructure) return;
    graphAbortRef.current?.abort();
    const controller = new AbortController();
    graphAbortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedDatabase) params.set("database", selectedDatabase);
      const res = await fetch(
        `/api/servers/${server.id}/graph?${params.toString()}`,
        { signal: controller.signal }
      );
      const data = (await res.json().catch(() => ({}))) as {
        tables?: ObjectSchema[];
        foreignKeys?: ForeignKeySchema[];
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok || !Array.isArray(data.tables)) {
        setError(data.error ?? "Failed to load schema graph");
        setTables([]);
        setForeignKeys([]);
        return;
      }
      const nextTables = data.tables;
      const nextFks = data.foreignKeys ?? [];
      setTables(nextTables);
      setForeignKeys(nextFks);
      setPositions(computeInitialLayout(nextTables, nextFks));
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      setError("Network error loading schema graph");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [capabilities.supportsStructure, selectedDatabase, server.id]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadGraph();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      graphAbortRef.current?.abort();
    };
  }, [loadGraph]);

  const fkColumnsByTable = React.useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const fk of foreignKeys) {
      const k1 = getNodeKey(fk.fromSchema, fk.fromTable);
      if (!map.has(k1)) map.set(k1, new Set());
      map.get(k1)!.add(fk.fromColumn);
      if (!map.has(fk.fromTable)) map.set(fk.fromTable, new Set());
      map.get(fk.fromTable)!.add(fk.fromColumn);
    }
    return map;
  }, [foreignKeys]);

  const tableLookup = React.useMemo(() => {
    const map = new Map<string, ObjectSchema>();
    for (const t of tables) {
      map.set(getNodeKey(t.schema, t.objectName), t);
      map.set(t.objectName, t);
    }
    return map;
  }, [tables]);

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.kind === "pan") {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else {
      setPositions((prev) => ({
        ...prev,
        [drag.key]: {
          x: drag.origX + dx / zoom,
          y: drag.origY + dy / zoom,
        },
      }));
    }
  }

  function handlePointerUp() {
    dragRef.current = null;
  }

  function handleExportSvg() {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const rawSvg = serializer.serializeToString(svgRef.current);
    const blob = new Blob([rawSvg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${server.name.replace(/[^a-zA-Z0-9_-]/g, "_")}_schema_map.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Exported ER diagram SVG");
  }

  if (loading && tables.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        <span>Introspecting tables and foreign keys...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      </div>
    );
  }

  if (tables.length === 0) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <Network className="size-8 opacity-40" />
        <p>No tables found in this database to visualize.</p>
      </div>
    );
  }

  const selectedTableObj = selectedTableKey
    ? tableLookup.get(selectedTableKey) ?? null
    : null;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary" className="font-normal">
            {tables.length} table{tables.length === 1 ? "" : "s"}
          </Badge>
          <Badge variant="outline" className="font-normal">
            {foreignKeys.length} relation{foreignKeys.length === 1 ? "" : "s"}
          </Badge>
          <span className="hidden sm:inline">
            Drag tables to rearrange · drag canvas to pan
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {selectedTableObj && onJumpToTable && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-7 text-xs"
              onClick={() =>
                onJumpToTable({
                  name: selectedTableObj.objectName,
                  schema: selectedTableObj.schema,
                  type: "table",
                })
              }
            >
              Open {selectedTableObj.objectName}
              <ArrowUpRight className="size-3.5" />
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-7"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <span className="w-11 text-center font-mono text-[11px] text-muted-foreground tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-7"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
          >
            <ZoomIn className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-7"
            aria-label="Reset layout and zoom"
            title="Reset layout & zoom"
            onClick={() => {
              setPositions(computeInitialLayout(tables, foreignKeys));
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <Maximize2 className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => void loadGraph()}
            disabled={loading}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={handleExportSvg}
          >
            <Download className="size-3.5" />
            SVG
          </Button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden bg-muted/15 select-none">
        <svg
          ref={svgRef}
          className="size-full cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            if ((e.target as Element).closest("[data-er-node='true']")) return;
            setSelectedTableKey(null);
            dragRef.current = {
              kind: "pan",
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <defs>
            <pattern
              id="dbm-grid-dots"
              width="20"
              height="20"
              patternUnits="userSpaceOnUse"
            >
              <circle
                cx="1"
                cy="1"
                r="1"
                className="fill-border/80"
              />
            </pattern>
            <marker
              id="fk-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="fill-muted-foreground" />
            </marker>
            <marker
              id="fk-arrow-active"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="fill-blue-500" />
            </marker>
          </defs>

          <rect width="100%" height="100%" fill="url(#dbm-grid-dots)" />

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Relationship Edges */}
            {foreignKeys.map((fk, idx) => {
              const fromTable =
                tableLookup.get(getNodeKey(fk.fromSchema, fk.fromTable)) ??
                tableLookup.get(fk.fromTable);
              const toTable =
                tableLookup.get(getNodeKey(fk.toSchema, fk.toTable)) ??
                tableLookup.get(fk.toTable);
              if (!fromTable || !toTable) return null;

              const fromKey = getNodeKey(fromTable.schema, fromTable.objectName);
              const toKey = getNodeKey(toTable.schema, toTable.objectName);
              const fromPos = positions[fromKey];
              const toPos = positions[toKey];
              if (!fromPos || !toPos) return null;

              const fromColIdx = Math.max(
                0,
                Math.min(
                  15,
                  fromTable.columns.findIndex((c) => c.name === fk.fromColumn)
                )
              );
              const toColIdx = Math.max(
                0,
                Math.min(
                  15,
                  toTable.columns.findIndex((c) => c.name === fk.toColumn)
                )
              );

              const fromY =
                fromPos.y + HEADER_HEIGHT + fromColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
              const toY =
                toPos.y + HEADER_HEIGHT + toColIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

              const fromOnRight = fromPos.x >= toPos.x;
              const startX = fromOnRight ? fromPos.x : fromPos.x + NODE_WIDTH;
              const endX = fromOnRight ? toPos.x + NODE_WIDTH : toPos.x;
              const bend = Math.max(48, Math.abs(endX - startX) * 0.45);
              const cp1x = fromOnRight ? startX - bend : startX + bend;
              const cp2x = fromOnRight ? endX + bend : endX - bend;

              const isHighlighted =
                selectedTableKey === fromKey || selectedTableKey === toKey;

              return (
                <g key={`${fromKey}.${fk.fromColumn}->${toKey}.${fk.toColumn}:${idx}`}>
                  <path
                    d={`M ${startX} ${fromY} C ${cp1x} ${fromY}, ${cp2x} ${toY}, ${endX} ${toY}`}
                    fill="none"
                    className={
                      isHighlighted
                        ? "stroke-blue-500"
                        : "stroke-muted-foreground/55"
                    }
                    strokeWidth={isHighlighted ? 2.25 : 1.5}
                    markerEnd={
                      isHighlighted
                        ? "url(#fk-arrow-active)"
                        : "url(#fk-arrow)"
                    }
                  />
                  <circle
                    cx={startX}
                    cy={fromY}
                    r={3.5}
                    className={
                      isHighlighted
                        ? "fill-blue-500"
                        : "fill-muted-foreground/70"
                    }
                  />
                </g>
              );
            })}

            {/* Table Nodes */}
            {tables.map((table) => {
              const key = getNodeKey(table.schema, table.objectName);
              const pos = positions[key] ?? { x: 48, y: 48 };
              const height = getNodeHeight(table);
              const isSelected = selectedTableKey === key;
              const fkCols = fkColumnsByTable.get(key) ?? fkColumnsByTable.get(table.objectName);
              const visibleCols = table.columns.slice(0, 16);
              const hiddenCount = Math.max(0, table.columns.length - visibleCols.length);

              return (
                <g
                  key={key}
                  data-er-node="true"
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className="cursor-move"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedTableKey(key);
                    dragRef.current = {
                      kind: "node",
                      key,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: pos.x,
                      origY: pos.y,
                    };
                  }}
                >
                  <rect
                    width={NODE_WIDTH}
                    height={height}
                    rx={10}
                    className={`fill-card ${
                      isSelected ? "stroke-blue-500" : "stroke-border"
                    }`}
                    strokeWidth={isSelected ? 1.8 : 1}
                  />
                  <rect
                    width={NODE_WIDTH}
                    height={HEADER_HEIGHT}
                    rx={10}
                    className="fill-muted/60"
                  />
                  <line
                    x1={0}
                    y1={HEADER_HEIGHT}
                    x2={NODE_WIDTH}
                    y2={HEADER_HEIGHT}
                    className="stroke-border"
                    strokeWidth={1}
                  />
                  <text
                    x={12}
                    y={23}
                    className="fill-foreground font-mono text-[12px] font-semibold"
                  >
                    {table.objectName.length > 24
                      ? `${table.objectName.slice(0, 23)}…`
                      : table.objectName}
                  </text>
                  <text
                    x={NODE_WIDTH - 12}
                    y={23}
                    textAnchor="end"
                    className="fill-muted-foreground font-mono text-[10px]"
                  >
                    {table.columns.length} cols
                  </text>

                  {visibleCols.map((col, idx) => {
                    const y = HEADER_HEIGHT + idx * ROW_HEIGHT + 16;
                    const isFk = Boolean(fkCols?.has(col.name));
                    const typeStr =
                      col.dataType.length > 12
                        ? `${col.dataType.slice(0, 11)}…`
                        : col.dataType;

                    return (
                      <g key={col.name}>
                        {col.isPrimaryKey ? (
                          <KeyRound
                            x={10}
                            y={y - 10}
                            width={11}
                            height={11}
                            className="text-amber-500"
                          />
                        ) : isFk ? (
                          <Link2
                            x={10}
                            y={y - 10}
                            width={11}
                            height={11}
                            className="text-blue-500"
                          />
                        ) : (
                          <circle
                            cx={15.5}
                            cy={y - 4}
                            r={2}
                            className="fill-muted-foreground/40"
                          />
                        )}
                        <text
                          x={27}
                          y={y}
                          className={`font-mono text-[11px] ${
                            col.isPrimaryKey
                              ? "fill-foreground font-semibold"
                              : "fill-foreground/90"
                          }`}
                        >
                          {col.name.length > 16
                            ? `${col.name.slice(0, 15)}…`
                            : col.name}
                        </text>
                        <text
                          x={NODE_WIDTH - 10}
                          y={y}
                          textAnchor="end"
                          className="fill-muted-foreground font-mono text-[10px]"
                        >
                          {typeStr}
                        </text>
                      </g>
                    );
                  })}

                  {hiddenCount > 0 && (
                    <text
                      x={12}
                      y={HEADER_HEIGHT + visibleCols.length * ROW_HEIGHT + 16}
                      className="fill-muted-foreground text-[10px] italic"
                    >
                      +{hiddenCount} more column{hiddenCount === 1 ? "" : "s"}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
