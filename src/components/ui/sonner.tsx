"use client";

import * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener("dbm-theme-change", callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener("dbm-theme-change", callback);
    window.removeEventListener("storage", callback);
  };
}

function getThemeSnapshot(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerThemeSnapshot(): "dark" | "light" {
  return "light";
}

export function Toaster(props: ToasterProps) {
  const theme = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{
        classNames: {
          toast:
            "group toast bg-background text-foreground border-border shadow-lg",
          description: "text-muted-foreground",
        },
      }}
      {...props}
    />
  );
}
