"use client";

import * as React from "react";
import {
  DatabaseZap,
  ListTree,
  Network,
  Table2,
  Terminal,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataBrowser } from "@/components/workspace/data-browser";
import {
  ProvisionDialog,
  ProvisionTabCard,
} from "@/components/workspace/provision-dialog";
import { QueryRunner } from "@/components/workspace/query-runner";
import { SchemaGraph } from "@/components/workspace/schema-graph";
import { SidebarTree } from "@/components/workspace/sidebar-tree";
import { StructureViewer } from "@/components/workspace/structure-viewer";
import { UsersManager } from "@/components/workspace/users-manager";
import type {
  AdapterCapabilities,
  DatabaseInfo,
  ObjectInfo,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

export interface WorkspaceShellProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  initialDatabase?: string;
}

export function WorkspaceShell({
  server,
  capabilities,
  initialDatabase,
}: WorkspaceShellProps) {
  const [databases, setDatabases] = React.useState<DatabaseInfo[]>([]);
  const [loadingDatabases, setLoadingDatabases] = React.useState(
    capabilities.supportsDatabases
  );
  const [databasesError, setDatabasesError] = React.useState<string | null>(
    null
  );
  const [selectedDatabase, setSelectedDatabase] = React.useState<string>(
    capabilities.supportsDatabases
      ? initialDatabase?.trim() || server.databaseName || ""
      : ""
  );

  const [objects, setObjects] = React.useState<ObjectInfo[]>([]);
  const [loadingObjects, setLoadingObjects] = React.useState(false);
  const [objectsError, setObjectsError] = React.useState<string | null>(null);
  const [selectedObject, setSelectedObject] = React.useState<ObjectInfo | null>(
    null
  );

  const [searchQuery, setSearchQuery] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [activeTab, setActiveTab] = React.useState("data");
  const [provisionModalOpen, setProvisionModalOpen] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const dbAbortRef = React.useRef<AbortController | null>(null);
  const objAbortRef = React.useRef<AbortController | null>(null);

  const loadDatabases = React.useCallback(
    async (preferredDb?: string) => {
      if (!capabilities.supportsDatabases) {
        setDatabases([]);
        setLoadingDatabases(false);
        return;
      }

      dbAbortRef.current?.abort();
      const controller = new AbortController();
      dbAbortRef.current = controller;

      setLoadingDatabases(true);
      setDatabasesError(null);
      try {
        const res = await fetch(`/api/servers/${server.id}/databases`, {
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as {
          databases?: DatabaseInfo[];
          error?: string;
        };

        if (controller.signal.aborted) return;

        if (!res.ok || !Array.isArray(body.databases)) {
          setDatabasesError(body.error ?? "Failed to list databases");
          setDatabases([]);
          return;
        }

        const list = body.databases;
        setDatabases(list);

        setSelectedDatabase((current) => {
          const target = preferredDb ?? current;
          if (target && list.some((d) => d.name === target)) {
            return target;
          }
          if (
            server.databaseName &&
            list.some((d) => d.name === server.databaseName)
          ) {
            return server.databaseName;
          }
          const firstUserDb = list.find((d) => !d.isSystem);
          return firstUserDb?.name ?? list[0]?.name ?? "";
        });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setDatabasesError("Network error listing databases");
        setDatabases([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingDatabases(false);
        }
      }
    },
    [capabilities.supportsDatabases, server.databaseName, server.id]
  );

  const loadObjects = React.useCallback(
    async (database: string, search: string) => {
      objAbortRef.current?.abort();

      if (capabilities.supportsDatabases && !database) {
        setObjects([]);
        setSelectedObject(null);
        setLoadingObjects(false);
        return;
      }

      const controller = new AbortController();
      objAbortRef.current = controller;

      setLoadingObjects(true);
      setObjectsError(null);
      try {
        const params = new URLSearchParams();
        if (database) params.set("database", database);
        if (search.trim()) params.set("search", search.trim());

        const res = await fetch(
          `/api/servers/${server.id}/objects?${params.toString()}`,
          { signal: controller.signal }
        );
        const body = (await res.json().catch(() => ({}))) as {
          objects?: ObjectInfo[];
          error?: string;
        };

        if (controller.signal.aborted) return;

        if (!res.ok || !Array.isArray(body.objects)) {
          setObjectsError(body.error ?? "Failed to load objects");
          setObjects([]);
          return;
        }

        const list = body.objects;
        setObjects(list);

        setSelectedObject((current) => {
          if (current?.name === "*" && capabilities.supportsKeyValue) {
            return current;
          }
          if (
            current &&
            list.some(
              (o) =>
                o.name === current.name &&
                (o.schema ?? "") === (current.schema ?? "")
            )
          ) {
            return current;
          }
          if (capabilities.supportsKeyValue) {
            return list[0] ?? { name: "*", type: "key_prefix" };
          }
          return list[0] ?? null;
        });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setObjectsError("Network error loading objects");
        setObjects([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingObjects(false);
        }
      }
    },
    [
      capabilities.supportsDatabases,
      capabilities.supportsKeyValue,
      server.id,
    ]
  );

  React.useEffect(() => {
    if (!capabilities.supportsDatabases) {
      return;
    }
    const timer = window.setTimeout(() => {
      void loadDatabases();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      dbAbortRef.current?.abort();
    };
  }, [capabilities.supportsDatabases, loadDatabases]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      if (capabilities.supportsDatabases) {
        if (selectedDatabase) {
          void loadObjects(selectedDatabase, debouncedSearch);
        } else {
          setObjects([]);
          setSelectedObject(null);
        }
      } else {
        void loadObjects("", debouncedSearch);
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      objAbortRef.current?.abort();
    };
  }, [
    capabilities.supportsDatabases,
    debouncedSearch,
    loadObjects,
    selectedDatabase,
  ]);

  function handleSelectDatabase(dbName: string) {
    if (dbName !== selectedDatabase) {
      setSelectedObject(null);
      setSelectedDatabase(dbName);
    }
  }

  function handleSelectObject(obj: ObjectInfo) {
    setSelectedObject(obj);
    if (activeTab === "provision") {
      setActiveTab("data");
    }
  }

  function handleRefresh() {
    if (capabilities.supportsDatabases) {
      void loadDatabases(selectedDatabase);
    }
    void loadObjects(selectedDatabase, debouncedSearch);
  }

  const showDataTab =
    capabilities.supportsRowCrud || capabilities.supportsKeyValue;
  const showQueryTab =
    capabilities.supportsSqlQuery ||
    capabilities.supportsJsonQuery ||
    capabilities.supportsCommandQuery;

  return (
    <div className="flex h-[calc(100svh-3rem)] md:h-[calc(100svh-4rem-2px)] min-h-[560px] w-full flex-col overflow-hidden">
      <div className="flex-1 min-h-0">
        <ResizablePanelGroup direction="horizontal" className="h-full">
          <ResizablePanel
            defaultSize="22%"
            minSize="16%"
            maxSize="40%"
            className="min-w-[210px]"
          >
            <SidebarTree
              server={server}
              capabilities={capabilities}
              databases={databases}
              loadingDatabases={loadingDatabases}
              databasesError={databasesError}
              selectedDatabase={selectedDatabase}
              onSelectDatabase={handleSelectDatabase}
              objects={objects}
              loadingObjects={loadingObjects}
              objectsError={objectsError}
              selectedObject={selectedObject}
              onSelectObject={handleSelectObject}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onRefresh={handleRefresh}
              onOpenProvision={() => setProvisionModalOpen(true)}
              onDatabaseDeleted={(deletedName) => {
                if (selectedDatabase === deletedName) {
                  setSelectedObject(null);
                  setSelectedDatabase("");
                }
                void loadDatabases();
              }}
            />
          </ResizablePanel>

          <ResizableHandle withHandle />

          <ResizablePanel defaultSize="78%" minSize="60%">
            <Tabs
              value={activeTab}
              onValueChange={setActiveTab}
              className="flex h-full flex-col gap-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2">
                <TabsList className="h-8">
                  {showDataTab && (
                    <TabsTrigger value="data" className="text-xs">
                      <Table2 className="size-3.5" />
                      Data
                    </TabsTrigger>
                  )}
                  {showQueryTab && (
                    <TabsTrigger value="query" className="text-xs">
                      <Terminal className="size-3.5" />
                      Query
                    </TabsTrigger>
                  )}
                  {capabilities.supportsStructure && (
                    <TabsTrigger value="structure" className="text-xs">
                      <ListTree className="size-3.5" />
                      Structure
                    </TabsTrigger>
                  )}
                  {capabilities.supportsStructure && (
                    <TabsTrigger value="graph" className="text-xs">
                      <Network className="size-3.5" />
                      Schema Map
                    </TabsTrigger>
                  )}
                  {capabilities.supportsProvisioning && (
                    <TabsTrigger value="users" className="text-xs">
                      <Users className="size-3.5" />
                      Users
                    </TabsTrigger>
                  )}
                  {capabilities.supportsProvisioning && (
                    <TabsTrigger value="provision" className="text-xs">
                      <DatabaseZap className="size-3.5" />
                      Provision
                    </TabsTrigger>
                  )}
                </TabsList>

                <div className="flex items-center gap-2">
                  {selectedDatabase && (
                    <Badge
                      variant="secondary"
                      className="font-mono text-[11px] font-normal"
                    >
                      {capabilities.supportsKeyValue
                        ? `DB ${selectedDatabase}`
                        : selectedDatabase}
                    </Badge>
                  )}
                  {selectedObject && (
                    <Badge
                      variant="outline"
                      className="bg-background font-mono text-[11px] font-normal"
                    >
                      {selectedObject.schema ? `${selectedObject.schema}.` : ""}
                      {selectedObject.name}
                    </Badge>
                  )}
              {capabilities.supportsProvisioning && (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={server.readOnly}
                  title={
                    server.readOnly
                      ? "Disabled in Read-Only Safe Mode"
                      : "Provision a new isolated project database"
                  }
                  onClick={() => setProvisionModalOpen(true)}
                >
                  <DatabaseZap className="size-3.5" />
                  Provision Project DB
                </Button>
              )}
                </div>
              </div>

              {showDataTab && (
                <TabsContent
                  value="data"
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <DataBrowser
                    server={server}
                    capabilities={capabilities}
                    selectedDatabase={selectedDatabase}
                    selectedObject={selectedObject}
                    onRefreshObjects={() =>
                      void loadObjects(selectedDatabase, debouncedSearch)
                    }
                  />
                </TabsContent>
              )}

              {showQueryTab && (
                <TabsContent
                  value="query"
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <QueryRunner
                    server={server}
                    capabilities={capabilities}
                    selectedDatabase={selectedDatabase}
                    selectedObject={selectedObject}
                    objects={objects}
                  />
                </TabsContent>
              )}

              {capabilities.supportsStructure && (
                <TabsContent
                  value="structure"
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <StructureViewer
                    server={server}
                    capabilities={capabilities}
                    selectedDatabase={selectedDatabase}
                    selectedObject={selectedObject}
                    onSchemaMutated={() => {
                      void loadObjects(selectedDatabase, debouncedSearch);
                    }}
                    onTableDropped={() => {
                      setSelectedObject(null);
                      void loadObjects(selectedDatabase, debouncedSearch);
                    }}
                  />
                </TabsContent>
              )}

              {capabilities.supportsStructure && (
                <TabsContent
                  value="graph"
                  className="flex-1 min-h-0 overflow-hidden"
                >
                  <SchemaGraph
                    server={server}
                    capabilities={capabilities}
                    selectedDatabase={selectedDatabase}
                    onJumpToTable={(obj) => {
                      setSelectedObject(obj);
                      setActiveTab("data");
                    }}
                  />
                </TabsContent>
              )}

              {capabilities.supportsProvisioning && (
                <TabsContent
                  value="users"
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <UsersManager
                    server={server}
                    selectedDatabase={selectedDatabase}
                  />
                </TabsContent>
              )}

              {capabilities.supportsProvisioning && (
                <TabsContent
                  value="provision"
                  className="flex-1 min-h-0 overflow-auto"
                >
                  <ProvisionTabCard
                    server={server}
                    onProvisioned={(result) => {
                      void loadDatabases(result.databaseName);
                    }}
                  />
                </TabsContent>
              )}
            </Tabs>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      <ProvisionDialog
        server={server}
        open={provisionModalOpen}
        onOpenChange={setProvisionModalOpen}
        onProvisioned={(result) => {
          void loadDatabases(result.databaseName);
        }}
      />
    </div>
  );
}
