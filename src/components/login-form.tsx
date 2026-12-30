"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Database, Loader2, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

function sanitizeClientRedirect(rawFrom: string | null): string {
  if (!rawFrom) return "/";
  const trimmed = rawFrom.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return "/";
  }
  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (
      parsed.origin !== "http://localhost" ||
      !parsed.pathname.startsWith("/") ||
      parsed.pathname.startsWith("//")
    ) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const redirectTarget = sanitizeClientRedirect(searchParams.get("from"));

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        retryAfterSeconds?: number;
      };

      if (!res.ok) {
        if (res.status === 429 && data.retryAfterSeconds) {
          setError(
            `${data.error ?? "Too many login attempts."} Retry in ${data.retryAfterSeconds}s.`
          );
        } else {
          setError(data.error ?? "Sign in failed");
        }
        return;
      }

      router.push(redirectTarget);
      router.refresh();
    } catch {
      setError("Network error while attempting to sign in");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <form onSubmit={handleSubmit}>
        <FieldGroup>
          <div className="flex flex-col items-center gap-2 text-center">
            <div className="flex size-8 items-center justify-center rounded-md">
              <Database className="size-6" />
              <span className="sr-only">DB Manager</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight">
              Welcome to DB Manager
            </h1>
            <FieldDescription>
              Sign in with your administrator credentials for Dokploy.
            </FieldDescription>
          </div>

          {error && (
            <FieldError className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2">
              {error}
            </FieldError>
          )}

          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="username">Username</FieldLabel>
              <Input
                id="username"
                name="username"
                type="text"
                autoComplete="username"
                placeholder="admin"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
              />
            </Field>
          </div>

          <Field>
            <Button type="submit" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Signing in...
                </>
              ) : (
                "Sign in"
              )}
            </Button>
          </Field>

          <FieldSeparator>Security</FieldSeparator>

          <FieldDescription className="flex items-center justify-center gap-1.5 px-2 text-center text-xs">
            <ShieldCheck className="size-3.5 shrink-0" />
            <span>Signed HTTP-only session · AES-256-GCM encrypted vault</span>
          </FieldDescription>
        </FieldGroup>
      </form>
    </div>
  );
}
