"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ObjectInfo } from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";

function parseCsvRows(text: string): Record<string, unknown>[] {
  const lines: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      lines.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n") {
      row.push(cell);
      lines.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    lines.push(row);
  }

  const nonEmpty = lines.filter((r) => r.some((v) => v.trim() !== ""));
  if (nonEmpty.length < 2) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((vals) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      const v = vals[idx] ?? "";
      obj[h] = v === "" ? null : v;
    });
    return obj;
  });
}

export function ImportDataDialog({
  server,
  database,
  object,
  open,
  onOpenChange,
  onImported,
}: {
  server: PublicServer;
  database?: string;
  object: ObjectInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: () => void;
}) {
  const [rows, setRows] = React.useState<Record<string, unknown>[]>([]);
  const [truncatedNotice, setTruncatedNotice] = React.useState<string | null>(
    null
  );
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  function handleDialogOpenChange(next: boolean) {
    if (submitting) return;
    if (!next) {
      setRows([]);
      setParseError(null);
      setTruncatedNotice(null);
    }
    onOpenChange(next);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setParseError(null);
    setTruncatedNotice(null);
    setRows([]);
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onerror = () => {
      setParseError("Failed to read file from disk");
    };
    reader.onload = () => {
      const content = String(reader.result ?? "");
      try {
        if (file.name.toLowerCase().endsWith(".json")) {
          const parsed = JSON.parse(content);
          if (!Array.isArray(parsed)) {
            setParseError("JSON file must contain an array of row objects");
            return;
          }
          const valid = parsed.filter(
            (r): r is Record<string, unknown> =>
              Boolean(r) && typeof r === "object" && !Array.isArray(r)
          );
          if (valid.length === 0) {
            setParseError("No valid objects found in JSON file");
            return;
          }
          if (valid.length > 1000) {
            setTruncatedNotice(
              `File contained ${valid.length.toLocaleString()} rows; capped to the first 1,000 rows for this batch.`
            );
          }
          setRows(valid.slice(0, 1000));
        } else {
          const parsed = parseCsvRows(content);
          if (parsed.length === 0) {
            setParseError("CSV file must include a header row and at least 1 data row");
            return;
          }
          if (parsed.length > 1000) {
            setTruncatedNotice(
              `File contained ${parsed.length.toLocaleString()} rows; capped to the first 1,000 rows for this batch.`
            );
          }
          setRows(parsed.slice(0, 1000));
        }
      } catch {
        setParseError("Failed to parse file. Ensure valid CSV or JSON syntax.");
      }
    };
    reader.readAsText(file);
  }

  async function handleImport() {
    if (rows.length === 0) return;
    setSubmitting(true);
    setParseError(null);
    try {
      const res = await fetch(`/api/servers/${server.id}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          database: database || undefined,
          schema: object.schema,
          objectName: object.name,
          rows,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        insertedCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setParseError(data.error ?? "Import failed");
        return;
      }
      toast.success(
        `Imported ${data.insertedCount ?? 0} row(s)${
          data.failedCount ? ` (${data.failedCount} skipped)` : ""
        }`
      );
      setRows([]);
      onOpenChange(false);
      onImported?.();
    } catch {
      setParseError("Network error importing rows");
    } finally {
      setSubmitting(false);
    }
  }

  const previewCols = rows[0] ? Object.keys(rows[0]).slice(0, 6) : [];

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import CSV / JSON into {object.name}</DialogTitle>
          <DialogDescription>
            Upload a `.csv` (with headers) or `.json` array of objects (up to
            1,000 rows per batch).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="import-file-input">Data File (.csv or .json)</Label>
            <Input
              id="import-file-input"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              onChange={handleFileChange}
              disabled={submitting}
            />
          </div>

          {truncatedNotice && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              {truncatedNotice}
            </p>
          )}

          {rows.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Previewing first {Math.min(5, rows.length)} of{" "}
                <strong className="text-foreground">{rows.length}</strong> parsed
                row(s):
              </p>
              <div className="max-h-48 overflow-auto rounded-md border">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      {previewCols.map((c) => (
                        <TableHead key={c} className="font-mono text-xs">
                          {c}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.slice(0, 5).map((r, i) => (
                      <TableRow key={i}>
                        {previewCols.map((c) => (
                          <TableCell
                            key={c}
                            className="max-w-[140px] truncate font-mono text-xs"
                          >
                            {r[c] === null || r[c] === undefined
                              ? "NULL"
                              : String(r[c])}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {parseError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {parseError}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleImport()}
            disabled={submitting || rows.length === 0}
          >
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Importing...
              </>
            ) : (
              <>
                <Upload className="size-4" />
                Import {rows.length > 0 ? `${rows.length} Row(s)` : ""}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
