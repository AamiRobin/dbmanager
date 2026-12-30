"use client";

import * as React from "react";
import { toast } from "sonner";
import { KeyRound, Layers, ListTree, Loader2, Plus, Trash2 } from "lucide-react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import {
  AddColumnDialog,
  CreateTableDialog,
} from "@/components/workspace/visual-ddl-dialogs";
import type {
  AdapterCapabilities,
  ObjectInfo,
  ObjectSchema,
} from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

export interface StructureViewerProps {
  server: PublicServer;
  capabilities: AdapterCapabilities;
  selectedDatabase: string;
  selectedObject: ObjectInfo | null;
  onSchemaMutated?: () => void;
  onTableDropped?: () => void;
}

export function StructureViewer({
  server,
  capabilities,
  selectedDatabase,
  selectedObject,
  onSchemaMutated,
  onTableDropped,
}: StructureViewerProps) {
  const [schema, setSchema] = React.useState<ObjectSchema | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const [createTableOpen, setCreateTableOpen] = React.useState(false);
  const [addColumnOpen, setAddColumnOpen] = React.useState(false);
  const [dropTableOpen, setDropTableOpen] = React.useState(false);

  React.useEffect(() => {
    if (!capabilities.supportsStructure || !selectedObject) {
      return;
    }

    let cancelled = false;
    const targetName = selectedObject.name;
    const targetSchema = selectedObject.schema;

    async function loadSchema() {
      const params = new URLSearchParams();
      if (selectedDatabase) params.set("database", selectedDatabase);
      if (targetSchema) params.set("schema", targetSchema);
      params.set("object", targetName);

      try {
        const res = await fetch(
          `/api/servers/${server.id}/schema?${params.toString()}`
        );
        const data = (await res.json().catch(() => ({}))) as {
          schema?: ObjectSchema;
          error?: string;
        };
        if (cancelled) return;

        if (!res.ok || !data.schema) {
          setError(data.error ?? "Failed to load table structure");
          setSchema(null);
          return;
        }
        setError(null);
        setSchema(data.schema);
      } catch {
        if (!cancelled) {
          setError("Network error loading schema");
          setSchema(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setLoading(true);
        setError(null);
        void loadSchema();
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    capabilities.supportsStructure,
    refreshTick,
    selectedDatabase,
    selectedObject,
    server.id,
  ]);

  async function handleConfirmDropTable() {
    if (!selectedObject) return;
    const res = await fetch(`/api/servers/${server.id}/ddl`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "drop_table",
        database: selectedDatabase || undefined,
        schema: selectedObject.schema,
        tableName: selectedObject.name,
        confirmName: selectedObject.name,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to drop table");
    }
    toast.success(`Dropped table "${selectedObject.name}"`);
    onTableDropped?.();
  }

  if (!capabilities.supportsStructure) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Schema inspection is not applicable for {server.engine}.
      </div>
    );
  }

  if (!selectedObject) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        <ListTree className="size-8 opacity-40" />
        <p>Select a table from the sidebar to inspect columns and indexes.</p>
        {!server.readOnly && (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreateTableOpen(true)}
          >
            <Plus className="size-4" />
            Create New Table
          </Button>
        )}
        <CreateTableDialog
          server={server}
          database={selectedDatabase}
          open={createTableOpen}
          onOpenChange={setCreateTableOpen}
          onCreated={() => onSchemaMutated?.()}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        <span>Loading structure for {selectedObject.name}...</span>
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

  if (!schema) {
    return null;
  }

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          Visual Schema Designer ·{" "}
          <span className="font-mono text-foreground">
            {schema.schema ? `${schema.schema}.` : ""}
            {schema.objectName}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={server.readOnly}
            onClick={() => setAddColumnOpen(true)}
          >
            <Plus className="size-3.5" />
            Add Column
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={server.readOnly}
            onClick={() => setCreateTableOpen(true)}
          >
            <Plus className="size-3.5" />
            New Table
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={server.readOnly}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setDropTableOpen(true)}
          >
            <Trash2 className="size-3.5" />
            Drop Table
          </Button>
        </div>
      </div>

      <Card className="gap-0 overflow-hidden py-0 shadow-xs">
        <CardHeader className="border-b py-4">
          <CardTitle className="flex items-center gap-2 text-base">
            <Layers className="size-4 text-primary" />
            <span>Columns</span>
            <Badge variant="secondary" className="ml-1 font-normal">
              {schema.columns.length}
            </Badge>
          </CardTitle>
          <CardDescription className="font-mono text-xs">
            {schema.schema ? `${schema.schema}.` : ""}
            {schema.objectName}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {schema.columns.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No columns found.</p>
          ) : (
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">Column</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Nullable</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead className="pr-4">Default</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schema.columns.map((col) => (
                  <TableRow key={col.name}>
                    <TableCell className="pl-4 font-mono text-xs font-medium">
                      {col.name}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-[11px] font-normal">
                        {col.dataType}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={col.nullable ? "secondary" : "outline"}
                        className="text-[10px] font-normal"
                      >
                        {col.nullable ? "NULL" : "NOT NULL"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {col.isPrimaryKey ? (
                        <Badge className="gap-1 text-[10px]">
                          <KeyRound className="size-3" />
                          PK
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 font-mono text-xs text-muted-foreground">
                      {col.defaultValue ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="gap-0 overflow-hidden py-0 shadow-xs">
        <CardHeader className="border-b py-4">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListTree className="size-4 text-primary" />
            <span>Indexes</span>
            <Badge variant="secondary" className="ml-1 font-normal">
              {schema.indexes.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {schema.indexes.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No indexes found.</p>
          ) : (
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">Index Name</TableHead>
                  <TableHead>Columns</TableHead>
                  <TableHead>Unique</TableHead>
                  <TableHead className="pr-4">Definition</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schema.indexes.map((idx) => (
                  <TableRow key={idx.name}>
                    <TableCell className="pl-4 font-mono text-xs font-medium">
                      {idx.name}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {idx.columns.join(", ") || "—"}
                    </TableCell>
                    <TableCell>
                      {idx.unique ? (
                        <Badge variant="default" className="text-[10px]">
                          UNIQUE
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] font-normal">
                          INDEX
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 max-w-md truncate font-mono text-xs text-muted-foreground">
                      {idx.definition ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <CreateTableDialog
        server={server}
        database={selectedDatabase}
        schema={schema.schema}
        open={createTableOpen}
        onOpenChange={setCreateTableOpen}
        onCreated={() => onSchemaMutated?.()}
      />

      <AddColumnDialog
        server={server}
        database={selectedDatabase}
        schema={schema.schema}
        tableName={schema.objectName}
        open={addColumnOpen}
        onOpenChange={setAddColumnOpen}
        onAdded={() => {
          setRefreshTick((t) => t + 1);
          onSchemaMutated?.();
        }}
      />

      <ConfirmNameDialog
        open={dropTableOpen}
        onOpenChange={setDropTableOpen}
        title="Drop Table"
        description={`Permanently drops table "${schema.objectName}" and all of its rows.`}
        targetName={schema.objectName}
        targetLabel="table name"
        confirmLabel="Drop Table"
        onConfirm={handleConfirmDropTable}
      />
    </div>
  );
}
