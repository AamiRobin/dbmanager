"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  buildAddColumnSql,
  buildCreateTableSql,
  type VisualColumnInput,
} from "@/lib/ddl";
import type { DbEngine, PublicServer } from "@/lib/db/schema";

const TYPE_OPTIONS: Record<string, string[]> = {
  postgres: [
    "SERIAL",
    "BIGSERIAL",
    "INTEGER",
    "BIGINT",
    "TEXT",
    "VARCHAR(255)",
    "BOOLEAN",
    "NUMERIC(10,2)",
    "JSONB",
    "UUID",
    "TIMESTAMPTZ",
  ],
  mariadb: [
    "INT",
    "BIGINT",
    "VARCHAR(255)",
    "TEXT",
    "BOOLEAN",
    "DECIMAL(10,2)",
    "JSON",
    "TIMESTAMP",
  ],
  mysql: [
    "INT",
    "BIGINT",
    "VARCHAR(255)",
    "TEXT",
    "BOOLEAN",
    "DECIMAL(10,2)",
    "JSON",
    "TIMESTAMP",
  ],
  sqlite: ["INTEGER", "TEXT", "REAL", "BLOB", "NUMERIC"],
};

function getTypesForEngine(engine: DbEngine): string[] {
  return TYPE_OPTIONS[engine] ?? TYPE_OPTIONS.sqlite;
}

export function CreateTableDialog({
  server,
  database,
  schema,
  open,
  onOpenChange,
  onCreated,
}: {
  server: PublicServer;
  database?: string;
  schema?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (tableName: string) => void;
}) {
  const typeChoices = getTypesForEngine(server.engine);
  const [tableName, setTableName] = React.useState("");
  const [columns, setColumns] = React.useState<VisualColumnInput[]>([
    {
      name: "id",
      type: server.engine === "postgres" ? "SERIAL" : "INTEGER",
      primaryKey: true,
      nullable: false,
      unique: false,
      defaultValue: "",
    },
    {
      name: "name",
      type: "TEXT",
      primaryKey: false,
      nullable: false,
      unique: false,
      defaultValue: "",
    },
    {
      name: "created_at",
      type: server.engine === "postgres" ? "TIMESTAMPTZ" : "TEXT",
      primaryKey: false,
      nullable: false,
      unique: false,
      defaultValue: "CURRENT_TIMESTAMP",
    },
  ]);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const preview = React.useMemo(() => {
    if (!tableName.trim()) return "";
    try {
      return buildCreateTableSql({
        engine: server.engine,
        tableName: tableName.trim(),
        schema,
        columns,
      });
    } catch (e) {
      return `-- ${e instanceof Error ? e.message : "Invalid DDL"}`;
    }
  }, [columns, schema, server.engine, tableName]);

  function updateCol(idx: number, patch: Partial<VisualColumnInput>) {
    setColumns((prev) =>
      prev.map((col, i) => (i === idx ? { ...col, ...patch } : col))
    );
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/servers/${server.id}/ddl`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_table",
          database: database || undefined,
          schema: schema || undefined,
          tableName: tableName.trim(),
          columns,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        tableName?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Failed to create table");
        return;
      }
      toast.success(`Created table "${tableName.trim()}"`);
      onOpenChange(false);
      onCreated?.(tableName.trim());
      setTableName("");
    } catch {
      setError("Network error creating table");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create Table</DialogTitle>
          <DialogDescription>
            Visually define columns and preview the generated DDL before running
            it on {server.name}.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ddl-table-name">Table Name</Label>
            <Input
              id="ddl-table-name"
              required
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder="invoices"
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Columns</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  setColumns((prev) => [
                    ...prev,
                    {
                      name: "",
                      type: typeChoices[0] ?? "TEXT",
                      nullable: true,
                      primaryKey: false,
                      unique: false,
                      defaultValue: "",
                    },
                  ])
                }
              >
                <Plus className="size-3.5" />
                Add Column
              </Button>
            </div>

            <div className="space-y-2">
              {columns.map((col, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 items-center gap-2 rounded-md border bg-muted/20 p-2"
                >
                  <Input
                    required
                    value={col.name}
                    onChange={(e) => updateCol(idx, { name: e.target.value })}
                    placeholder="column_name"
                    className="col-span-3 h-8 bg-background font-mono text-xs"
                  />
                  <Select
                    value={col.type}
                    onValueChange={(v) => updateCol(idx, { type: v })}
                  >
                    <SelectTrigger size="sm" className="col-span-3 h-8 bg-background font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {typeChoices.map((t) => (
                        <SelectItem key={t} value={t} className="font-mono text-xs">
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={col.defaultValue ?? ""}
                    onChange={(e) =>
                      updateCol(idx, { defaultValue: e.target.value })
                    }
                    placeholder="Default"
                    className="col-span-2 h-8 bg-background font-mono text-xs"
                  />
                  <div className="col-span-3 flex items-center justify-center gap-2 text-[11px]">
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(col.primaryKey)}
                        onChange={(e) =>
                          updateCol(idx, { primaryKey: e.target.checked })
                        }
                      />
                      PK
                    </label>
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={!col.nullable}
                        onChange={(e) =>
                          updateCol(idx, { nullable: !e.target.checked })
                        }
                      />
                      NN
                    </label>
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(col.unique)}
                        onChange={(e) =>
                          updateCol(idx, { unique: e.target.checked })
                        }
                      />
                      UQ
                    </label>
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove column ${col.name || idx + 1}`}
                      title="Remove column"
                      className="size-7 text-destructive hover:text-destructive"
                      disabled={columns.length <= 1 || submitting}
                      onClick={() =>
                        setColumns((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {preview && (
            <div className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                Generated SQL Preview
              </span>
              <pre className="max-h-36 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs">
                {preview}
              </pre>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !tableName.trim()}>
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create Table"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddColumnDialog({
  server,
  database,
  schema,
  tableName,
  open,
  onOpenChange,
  onAdded,
}: {
  server: PublicServer;
  database?: string;
  schema?: string;
  tableName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: () => void;
}) {
  const typeChoices = getTypesForEngine(server.engine);
  const [colName, setColName] = React.useState("");
  const [colType, setColType] = React.useState(
    typeChoices.includes("TEXT")
      ? "TEXT"
      : typeChoices.includes("VARCHAR(255)")
      ? "VARCHAR(255)"
      : typeChoices[0] ?? "TEXT"
  );
  const [nullable, setNullable] = React.useState(true);
  const [defaultValue, setDefaultValue] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const preview = React.useMemo(() => {
    if (!colName.trim()) return "";
    try {
      return buildAddColumnSql({
        engine: server.engine,
        tableName,
        schema,
        column: {
          name: colName.trim(),
          type: colType,
          nullable,
          defaultValue: defaultValue.trim() || null,
        },
      });
    } catch (e) {
      return `-- ${e instanceof Error ? e.message : "Invalid DDL"}`;
    }
  }, [colName, colType, defaultValue, nullable, schema, server.engine, tableName]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/servers/${server.id}/ddl`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_column",
          database: database || undefined,
          schema: schema || undefined,
          tableName,
          column: {
            name: colName.trim(),
            type: colType,
            nullable,
            defaultValue: defaultValue.trim() || null,
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to add column");
        return;
      }
      toast.success(`Added column "${colName.trim()}" to ${tableName}`);
      setColName("");
      setDefaultValue("");
      onOpenChange(false);
      onAdded?.();
    } catch {
      setError("Network error adding column");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Column to {tableName}</DialogTitle>
          <DialogDescription>
            Safely alters the table schema with validated DDL.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="add-col-name">Column Name</Label>
            <Input
              id="add-col-name"
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="status"
              className="font-mono text-xs"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Data Type</Label>
              <Select value={colType} onValueChange={setColType}>
                <SelectTrigger className="w-full font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {typeChoices.map((t) => (
                    <SelectItem key={t} value={t} className="font-mono text-xs">
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Default Value</Label>
              <Input
                value={defaultValue}
                onChange={(e) => setDefaultValue(e.target.value)}
                placeholder="optional"
                className="font-mono text-xs"
              />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={!nullable}
              onChange={(e) => setNullable(!e.target.checked)}
            />
            <span>NOT NULL (provide a default if table already has rows)</span>
          </label>
          {preview && (
            <pre className="overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs">
              {preview}
            </pre>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !colName.trim()}>
              {submitting ? "Adding..." : "Add Column"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
