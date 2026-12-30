"use client";

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  Database,
  DatabaseZap,
  FolderOpen,
  Key,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import type {
  AdapterCapabilities,
  DatabaseInfo,
  ObjectInfo,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

export interface SidebarTreeProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  databases: DatabaseInfo[];
  loadingDatabases: boolean;
  databasesError: string | null;
  selectedDatabase: string;
  onSelectDatabase: (database: string) => void;
  objects: ObjectInfo[];
  loadingObjects: boolean;
  objectsError: string | null;
  selectedObject: ObjectInfo | null;
  onSelectObject: (obj: ObjectInfo) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onRefresh: () => void;
  onOpenProvision: () => void;
  onDatabaseDeleted: (databaseName: string) => void;
}

export function SidebarTree({
  server,
  capabilities,
  databases,
  loadingDatabases,
  databasesError,
  selectedDatabase,
  onSelectDatabase,
  objects,
  loadingObjects,
  objectsError,
  selectedObject,
  onSelectObject,
  searchQuery,
  onSearchChange,
  onRefresh,
  onOpenProvision,
  onDatabaseDeleted,
}: SidebarTreeProps) {
  const [collapsedSchemas, setCollapsedSchemas] = React.useState<
    Record<string, boolean>
  >({});
  const [dropTargetDb, setDropTargetDb] = React.useState<string | null>(null);

  const groupedBySchema = React.useMemo(() => {
    if (!capabilities.supportsSchemas) {
      return null;
    }
    const groups = new Map<string, ObjectInfo[]>();
    for (const obj of objects) {
      const schemaName = obj.schema || "public";
      const existing = groups.get(schemaName);
      if (existing) {
        existing.push(obj);
      } else {
        groups.set(schemaName, [obj]);
      }
    }
    return Array.from(groups.entries());
  }, [capabilities.supportsSchemas, objects]);

  function toggleSchema(schemaName: string) {
    setCollapsedSchemas((prev) => ({
      ...prev,
      [schemaName]: !prev[schemaName],
    }));
  }

  async function handleConfirmDropDatabase() {
    if (!dropTargetDb) return;
    const res = await fetch(`/api/servers/${server.id}/databases`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        databaseName: dropTargetDb,
        confirmName: dropTargetDb,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to drop database");
    }
    onDatabaseDeleted(dropTargetDb);
  }

  function renderObjectList(items: ObjectInfo[]) {
    if (items.length === 0) {
      return (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          No {capabilities.objectLabel.toLowerCase()}s found.
        </p>
      );
    }

    return (
      <div className="space-y-0.5">
        {items.map((obj) => {
          const isSelected =
            selectedObject?.name === obj.name &&
            (selectedObject?.schema ?? "") === (obj.schema ?? "");

          return (
            <button
              key={`${obj.schema ?? ""}:${obj.name}`}
              type="button"
              onClick={() => onSelectObject(obj)}
              className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                isSelected
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              }`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {capabilities.supportsKeyValue ? (
                  <Key
                    className={`size-3.5 shrink-0 ${
                      isSelected ? "text-foreground" : "opacity-70"
                    }`}
                  />
                ) : obj.type === "collection" ? (
                  <Layers
                    className={`size-3.5 shrink-0 ${
                      isSelected ? "text-foreground" : "opacity-70"
                    }`}
                  />
                ) : (
                  <Table2
                    className={`size-3.5 shrink-0 ${
                      isSelected ? "text-foreground" : "opacity-70"
                    }`}
                  />
                )}
                <span className="truncate font-mono">{obj.name}</span>
              </span>

              {capabilities.supportsKeyValue && obj.keyType ? (
                <Badge
                  variant={isSelected ? "secondary" : "outline"}
                  className="h-4 px-1 text-[10px] uppercase shrink-0"
                >
                  {obj.keyType}
                </Badge>
              ) : obj.type === "view" ? (
                <Badge
                  variant={isSelected ? "secondary" : "outline"}
                  className="h-4 px-1 text-[10px] shrink-0"
                >
                  view
                </Badge>
              ) : obj.rowCountEstimate !== undefined &&
                obj.rowCountEstimate >= 0 ? (
                <span
                  className={`text-[10px] tabular-nums shrink-0 ${
                    isSelected
                      ? "text-foreground/70"
                      : "text-muted-foreground"
                  }`}
                >
                  {obj.rowCountEstimate}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  }

  function renderObjectsSection() {
    if (loadingObjects) {
      return (
        <div className="space-y-1.5 px-2 py-1">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-5/6" />
          <Skeleton className="h-6 w-4/6" />
        </div>
      );
    }

    if (objectsError) {
      return (
        <p className="rounded border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
          {objectsError}
        </p>
      );
    }

    return (
      <div className="space-y-1">
        {capabilities.supportsKeyValue && (
          <button
            type="button"
            onClick={() =>
              onSelectObject({
                name: "*",
                type: "key_prefix",
              })
            }
            className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
              selectedObject?.name === "*"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/60 hover:bg-accent text-foreground"
            }`}
          >
            <Search className="size-3.5 shrink-0" />
            <span>Browse Keys (SCAN *)</span>
          </button>
        )}

        {groupedBySchema ? (
          groupedBySchema.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              No tables found.
            </p>
          ) : (
            groupedBySchema.map(([schemaName, schemaObjects]) => {
              const isCollapsed = Boolean(collapsedSchemas[schemaName]);
              return (
                <div key={schemaName} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleSchema(schemaName)}
                    className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0" />
                    )}
                    <FolderOpen className="size-3.5 shrink-0" />
                    <span className="truncate">{schemaName}</span>
                    <span className="ml-auto text-[10px] tabular-nums">
                      {schemaObjects.length}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <div className="pl-3">{renderObjectList(schemaObjects)}</div>
                  )}
                </div>
              );
            })
          )
        ) : (
          renderObjectList(objects)
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-muted/20">
      <div className="space-y-2.5 border-b p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
              Object Explorer
            </span>
            <h2 className="truncate text-sm font-semibold leading-tight">
              {server.name}
            </h2>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onRefresh}
            title="Refresh explorer"
            aria-label="Refresh explorer"
          >
            <RefreshCw
              className={`size-3.5 ${
                loadingDatabases || loadingObjects ? "animate-spin" : ""
              }`}
            />
          </Button>
        </div>

        {capabilities.supportsProvisioning && (
          <Button
            type="button"
            size="sm"
            className="h-8 w-full text-xs"
            disabled={server.readOnly}
            title={
              server.readOnly
                ? "Disabled in Read-Only Safe Mode"
                : "Create a new isolated project database"
            }
            onClick={onOpenProvision}
          >
            <Plus className="size-3.5" />
            New Project DB
          </Button>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              capabilities.supportsKeyValue
                ? "SCAN pattern (e.g. user:*)"
                : `Search ${capabilities.objectLabel.toLowerCase()}s...`
            }
            className="h-8 bg-background pl-8 text-xs shadow-none"
          />
        </div>
      </div>

      <ScrollArea className="flex-1 min-h-0">
        <div className="space-y-2 p-2">
          {capabilities.supportsDatabases ? (
            loadingDatabases ? (
              <div className="space-y-2 p-1">
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
              </div>
            ) : databasesError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                {databasesError}
              </div>
            ) : databases.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                No databases available.
              </p>
            ) : (
              databases.map((db) => {
                const isSelectedDb = selectedDatabase === db.name;
                const canDrop =
                  capabilities.supportsProvisioning &&
                  !server.readOnly &&
                  !db.isSystem;

                return (
                  <div key={db.name} className="space-y-1">
                    <div
                      className={`group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors ${
                        isSelectedDb
                          ? "bg-accent font-medium text-accent-foreground"
                          : "hover:bg-accent/60 text-foreground"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectDatabase(db.name)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                      >
                        {isSelectedDb ? (
                          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <Database className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate font-mono">
                          {capabilities.supportsKeyValue
                            ? `DB ${db.name}`
                            : db.name}
                        </span>
                      </button>

                      {capabilities.supportsKeyValue &&
                        db.sizeBytes !== undefined && (
                          <Badge
                            variant="secondary"
                            className="h-4 px-1.5 text-[10px] tabular-nums"
                          >
                            {db.sizeBytes}
                          </Badge>
                        )}

                      {db.isSystem && (
                        <span className="text-[10px] text-muted-foreground">
                          sys
                        </span>
                      )}

                      {canDrop && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDropTargetDb(db.name);
                          }}
                          title={`Drop database ${db.name}`}
                          aria-label={`Drop database ${db.name}`}
                          className="rounded p-0.5 text-muted-foreground opacity-60 transition-opacity hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>

                    {isSelectedDb && (
                      <div className="ml-3 border-l pl-2">
                        {renderObjectsSection()}
                      </div>
                    )}
                  </div>
                );
              })
            )
          ) : (
            <div className="space-y-1.5">
              <div
                className="flex min-w-0 items-center gap-1.5 rounded-md border bg-background/70 px-2 py-1.5 text-xs font-medium"
                title={server.databaseName || "SQLite Database"}
              >
                <DatabaseZap className="size-3.5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate font-mono">
                  {server.databaseName
                    ? server.databaseName.split("/").pop() || server.databaseName
                    : "SQLite Database"}
                </span>
              </div>
              {renderObjectsSection()}
            </div>
          )}

          {loadingObjects && !loadingDatabases && (
            <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              <span>Loading {capabilities.objectLabel.toLowerCase()}s...</span>
            </div>
          )}
        </div>
      </ScrollArea>

      <ConfirmNameDialog
        open={dropTargetDb !== null}
        onOpenChange={(open) => {
          if (!open) setDropTargetDb(null);
        }}
        title="Drop Database"
        description={
          <span>
            This permanently deletes the database{" "}
            <strong className="text-foreground">{dropTargetDb}</strong> and all
            of its data. This action cannot be undone.
          </span>
        }
        targetName={dropTargetDb ?? ""}
        targetLabel="database name"
        confirmLabel="Drop Database"
        onConfirm={handleConfirmDropDatabase}
      />
    </div>
  );
}
