"use client";

import * as React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface ConfirmNameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  targetName: string;
  targetLabel?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
  loading?: boolean;
  error?: string | null;
}

export function ConfirmNameDialog({
  open,
  onOpenChange,
  title,
  description,
  targetName,
  targetLabel = "name",
  confirmLabel = "Delete",
  onConfirm,
  loading = false,
  error = null,
}: ConfirmNameDialogProps) {
  const dialogKey = `${open ? "1" : "0"}:${targetName}`;
  const [typedState, setTypedState] = React.useState<{
    key: string;
    value: string;
  }>({ key: dialogKey, value: "" });
  const [submitting, setSubmitting] = React.useState(false);
  const [errorState, setErrorState] = React.useState<{
    key: string;
    message: string | null;
  }>({ key: dialogKey, message: null });
  const inputId = React.useId();

  const typedName = typedState.key === dialogKey ? typedState.value : "";
  const localError = errorState.key === dialogKey ? errorState.message : null;
  const isBusy = loading || submitting;
  const isMatched = targetName.length > 0 && typedName === targetName;
  const displayError = error ?? localError;

  async function handleConfirmClick(
    event: React.MouseEvent<HTMLButtonElement>
  ) {
    event.preventDefault();
    if (!isMatched || isBusy) {
      return;
    }

    setErrorState({ key: dialogKey, message: null });
    setSubmitting(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setErrorState({
        key: dialogKey,
        message: err instanceof Error ? err.message : "Operation failed",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && isMatched && !isBusy) {
      event.preventDefault();
      setErrorState({ key: dialogKey, message: null });
      setSubmitting(true);
      try {
        await onConfirm();
        onOpenChange(false);
      } catch (err) {
        setErrorState({
          key: dialogKey,
          message: err instanceof Error ? err.message : "Operation failed",
        });
      } finally {
        setSubmitting(false);
      }
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isBusy) {
          onOpenChange(nextOpen);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="size-5 shrink-0" />
            <span>{title}</span>
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm text-muted-foreground">
              {description && <div>{description}</div>}
              <p>
                To confirm, type the exact {targetLabel}{" "}
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">
                  {targetName}
                </code>{" "}
                below.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-2">
          <Label htmlFor={inputId} className="text-xs font-medium">
            Confirm {targetLabel}
          </Label>
          <Input
            id={inputId}
            type="text"
            value={typedName}
            onChange={(e) =>
              setTypedState({ key: dialogKey, value: e.target.value })
            }
            onKeyDown={handleKeyDown}
            placeholder={targetName}
            autoComplete="off"
            spellCheck={false}
            disabled={isBusy}
          />
          {displayError && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {displayError}
            </p>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isBusy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleConfirmClick}
            disabled={!isMatched || isBusy}
            className="bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/80 dark:hover:bg-destructive"
          >
            {isBusy ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Deleting...
              </>
            ) : (
              confirmLabel
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
