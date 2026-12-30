"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  DatabaseZap,
  KeyRound,
  Loader2,
  ShieldAlert,
} from "lucide-react";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copyToClipboard } from "@/lib/clipboard";
import type { ProvisionResult } from "@/lib/adapters/types";
import type { PublicServer } from "@/lib/db/schema";
import { DDL_IDENTIFIER_REGEX, RESERVED_DB_NAMES } from "@/lib/validators";

function validateProjectNameInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Project name is required";
  }
  if (!DDL_IDENTIFIER_REGEX.test(trimmed)) {
    return "Must start with a lowercase letter and use 2–41 lowercase letters, digits, or underscores (/^[a-z][a-z0-9_]{1,40}$/)";
  }
  if (RESERVED_DB_NAMES.has(trimmed)) {
    return `"${trimmed}" is a reserved database name`;
  }
  return null;
}

function CopyField({
  label,
  value,
  mono = true,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  const [copied, setCopied] = React.useState(false);

  async function handleCopy() {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(true);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error(`Unable to copy ${label}. Please select and copy manually.`);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={handleCopy}
        >
          {copied ? (
            <>
              <Check className="size-3 text-emerald-500" />
              Copied
            </>
          ) : (
            <>
              <Copy className="size-3" />
              Copy
            </>
          )}
        </Button>
      </div>
      <div
        className={`rounded-md border bg-muted/50 px-3 py-2 text-xs break-all select-all ${
          mono ? "font-mono" : ""
        }`}
      >
        {value}
      </div>
    </div>
  );
}

export interface ProvisionPanelProps {
  server: PublicServer;
  onProvisioned?: (result: ProvisionResult) => void;
  onClose?: () => void;
}

export function ProvisionPanel({
  server,
  onProvisioned,
  onClose,
}: ProvisionPanelProps) {
  const [projectName, setProjectName] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ProvisionResult | null>(null);
  const inputId = React.useId();

  const validationError = validateProjectNameInput(projectName);
  const canSubmit = !validationError && !submitting;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched(true);
    if (validationError) return;

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`/api/servers/${server.id}/provision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectName: projectName.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        provision?: ProvisionResult;
        error?: string;
      };

      if (!res.ok || !data.provision) {
        setError(data.error ?? "Failed to provision project database");
        return;
      }

      setResult(data.provision);
      toast.success(`Provisioned database "${data.provision.databaseName}"`);
      onProvisioned?.(data.provision);
    } catch {
      setError("Network error while provisioning database");
    } finally {
      setSubmitting(false);
    }
  }

  function handleProvisionAnother() {
    setResult(null);
    setProjectName("");
    setTouched(false);
    setError(null);
  }

  if (result) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">
              One-Time Credentials — Copy Now
            </p>
            <p>
              This generated password and <code className="font-mono">DATABASE_URL</code> are
              displayed only once and are never persisted by DB Manager.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <CopyField label="DATABASE_URL" value={result.connectionUrl} />
          <div className="grid gap-3 sm:grid-cols-2">
            <CopyField label="Database Name" value={result.databaseName} />
            <CopyField label="Username" value={result.username} />
          </div>
          <CopyField label="Generated Password" value={result.password} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleProvisionAnother}
          >
            Provision Another
          </Button>
          {onClose && (
            <Button type="button" size="sm" onClick={onClose}>
              Done
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {server.readOnly && (
        <div
          role="alert"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
        >
          This server is in <strong>Read-Only Safe Mode</strong>. Disable
          Read-Only Mode in Server Connections to provision new databases.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Target server:</span>
        <Badge variant="secondary">{server.name}</Badge>
        <Badge variant="outline" className="uppercase">
          {server.engine}
        </Badge>
      </div>

      <div className="space-y-2">
        <Label htmlFor={inputId}>Project / Database Name</Label>
        <Input
          id={inputId}
          type="text"
          value={projectName}
          onChange={(e) => {
            setProjectName(e.target.value);
            if (!touched) setTouched(true);
          }}
          placeholder="my_app_prod"
          autoComplete="off"
          spellCheck={false}
          disabled={submitting || server.readOnly}
        />
        <p className="text-xs text-muted-foreground">
          Creates an isolated database and least-privilege user scoped solely to
          this database. Allowed pattern:{" "}
          <code className="font-mono">/^[a-z][a-z0-9_]&#123;1,40&#125;$/</code>
        </p>
        {touched && validationError && (
          <p className="text-xs text-destructive" role="alert">
            {validationError}
          </p>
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

      <div className="flex items-center justify-end gap-2">
        {onClose && (
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={!canSubmit || server.readOnly}>
          {submitting ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Provisioning...
            </>
          ) : (
            <>
              <KeyRound className="size-4" />
              Provision Project DB
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

export function ProvisionTabCard({
  server,
  onProvisioned,
}: {
  server: PublicServer;
  onProvisioned?: (result: ProvisionResult) => void;
}) {
  return (
    <div className="p-4 sm:p-6 max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <DatabaseZap className="size-5 text-primary" />
            <span>One-Click Project Database Provisioning</span>
          </CardTitle>
          <CardDescription>
            Automatically create an isolated database and dedicated
            least-privilege user with a strong generated password for your
            Dokploy project.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProvisionPanel server={server} onProvisioned={onProvisioned} />
        </CardContent>
      </Card>
    </div>
  );
}

export interface ProvisionDialogProps {
  server: PublicServer | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProvisioned?: (result: ProvisionResult) => void;
}

export function ProvisionDialog({
  server,
  open,
  onOpenChange,
  onProvisioned,
}: ProvisionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <DatabaseZap className="size-5 text-primary" />
            <span>Provision Project DB</span>
          </DialogTitle>
          <DialogDescription>
            Create an isolated database and scoped credentials on{" "}
            <span className="font-medium text-foreground">
              {server?.name ?? "selected server"}
            </span>
            .
          </DialogDescription>
        </DialogHeader>
        {server ? (
          <ProvisionPanel
            key={server.id}
            server={server}
            onProvisioned={onProvisioned}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
