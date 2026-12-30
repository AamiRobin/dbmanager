// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAdapterCapabilities } from "@/lib/adapters";
import type { DbEngine, PublicServer } from "@/lib/db/schema";

vi.mock("@uiw/react-codemirror", () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (val: string) => void;
  }) => (
    <textarea
      data-testid="codemirror-mock"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          // Simulate CodeMirror's Mod-Enter keymap: prevents default & dispatches
          // dbm-run-query WITHOUT calling stopPropagation(), letting the event bubble.
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("dbm-run-query"));
        }
      }}
    />
  ),
  Prec: {
    highest: (ext: unknown) => ext,
  },
  keymap: {
    of: (bindings: unknown) => bindings,
  },
}));

import { ConfirmNameDialog } from "@/components/workspace/confirm-name-dialog";
import { DataBrowser } from "@/components/workspace/data-browser";
import { QueryRunner } from "@/components/workspace/query-runner";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";

function installDomPolyfills() {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
}

function makePublicServer(engine: DbEngine): PublicServer {
  return {
    id: `srv-${engine}`,
    name: `My ${engine} Server`,
    engine,
    host: engine === "sqlite" ? null : "db-internal",
    port: engine === "sqlite" ? null : 5432,
    username: engine === "sqlite" ? null : "admin",
    hasPassword: engine !== "sqlite",
    hasConnectionUri: false,
    databaseName: engine === "sqlite" ? "/data/app.db" : engine === "redis" ? "0" : "app_db",
    sslEnabled: false,
    isInternalDokploy: true,
    readOnly: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

describe("Workspace UI Components (jsdom)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/databases")) {
          return new Response(
            JSON.stringify({
              databases: [{ name: "app_db", isSystem: false }],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (url.includes("/objects")) {
          return new Response(JSON.stringify({ objects: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/history")) {
          return new Response(JSON.stringify({ history: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/snippets")) {
          return new Response(JSON.stringify({ snippets: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe("ConfirmNameDialog", () => {
    it("disables confirm button until exact targetName is typed, then calls onConfirm on click", async () => {
      const onConfirm = vi.fn(async () => {});
      const onOpenChange = vi.fn();

      render(
        <ConfirmNameDialog
          open={true}
          onOpenChange={onOpenChange}
          title="Drop Database"
          targetName="prod_billing"
          targetLabel="database name"
          confirmLabel="Drop Database"
          onConfirm={onConfirm}
        />
      );

      const confirmButton = screen.getByRole("button", {
        name: "Drop Database",
      }) as HTMLButtonElement;
      const input = screen.getByPlaceholderText(
        "prod_billing"
      ) as HTMLInputElement;

      expect(confirmButton.disabled).toBe(true);

      // Partial/mismatched text keeps confirm disabled
      fireEvent.change(input, { target: { value: "prod_bill" } });
      expect(confirmButton.disabled).toBe(true);
      fireEvent.click(confirmButton);
      expect(onConfirm).not.toHaveBeenCalled();

      // Exact match enables confirm and triggers callback
      fireEvent.change(input, { target: { value: "prod_billing" } });
      expect(confirmButton.disabled).toBe(false);

      fireEvent.click(confirmButton);
      await waitFor(() => {
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    });
  });

  describe("WorkspaceShell capability-driven adaptation", () => {
    it.each<{
      engine: DbEngine;
      expectStructure: boolean;
      expectProvision: boolean;
    }>([
      { engine: "postgres", expectStructure: true, expectProvision: true },
      { engine: "mariadb", expectStructure: true, expectProvision: true },
      { engine: "mongodb", expectStructure: false, expectProvision: true },
      { engine: "redis", expectStructure: false, expectProvision: false },
      { engine: "sqlite", expectStructure: true, expectProvision: false },
    ])(
      "renders tabs and provisioning buttons according to AdapterCapabilities for $engine",
      async ({ engine, expectStructure, expectProvision }) => {
        const server = makePublicServer(engine);
        const capabilities = getAdapterCapabilities(engine);

        render(<WorkspaceShell server={server} capabilities={capabilities} />);

        // Data and Query tabs exist for all engines
        expect(screen.getByRole("tab", { name: /Data/i })).toBeTruthy();
        expect(screen.getByRole("tab", { name: /Query/i })).toBeTruthy();

        const structureTab = screen.queryByRole("tab", { name: /Structure/i });
        const provisionTab = screen.queryByRole("tab", { name: /Provision/i });
        const newProjectDbBtn = screen.queryByRole("button", {
          name: /New Project DB/i,
        });
        const headerProvisionBtn = screen.queryByRole("button", {
          name: /Provision Project DB/i,
        });

        if (expectStructure) {
          expect(structureTab).toBeTruthy();
        } else {
          expect(structureTab).toBeNull();
        }

        if (expectProvision) {
          expect(provisionTab).toBeTruthy();
          expect(newProjectDbBtn).toBeTruthy();
          expect(headerProvisionBtn).toBeTruthy();
        } else {
          expect(provisionTab).toBeNull();
          expect(newProjectDbBtn).toBeNull();
          expect(headerProvisionBtn).toBeNull();
        }

        // Let pending microtasks from mount effects settle cleanly
        await waitFor(() => {
          expect(fetch).toHaveBeenCalled();
        });
      }
    );
  });

  describe("Regression: QueryRunner shortcut & DataBrowser target switch", () => {
    it("QueryRunner executes POST /api/servers/[id]/query only once on Cmd/Ctrl+Enter inside editor", async () => {
      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes("/query") && init?.method === "POST") {
            return new Response(
              JSON.stringify({
                columns: ["ok"],
                rows: [{ ok: 1 }],
                rowCount: 1,
                executionTimeMs: 4,
                truncated: false,
                commandType: "SELECT",
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          if (url.includes("/history")) {
            return new Response(JSON.stringify({ history: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/snippets")) {
            return new Response(JSON.stringify({ snippets: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
      );
      vi.stubGlobal("fetch", fetchMock);

      const server = makePublicServer("postgres");
      const capabilities = getAdapterCapabilities("postgres");

      render(
        <QueryRunner
          server={server}
          capabilities={capabilities}
          selectedDatabase="app_db"
          selectedObject={{ name: "users", schema: "public", type: "table" }}
        />
      );

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining("/api/history")
        );
      });

      const editor = screen.getByTestId("codemirror-mock");
      fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(screen.getByText("4 ms")).toBeTruthy();
      });

      const queryPostCalls = fetchMock.mock.calls.filter(([url, init]) =>
        String(url).includes(`/api/servers/${server.id}/query`) &&
        init?.method === "POST"
      );
      expect(queryPostCalls).toHaveLength(1);
    });

    it("DataBrowser resets page, sorting, and filter atomically on selectedObject switch without stale-state double fetch", async () => {
      const dataRequests: string[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/schema")) {
          const obj = new URL(url, "http://localhost").searchParams.get("object");
          return new Response(
            JSON.stringify({
              schema: {
                objectName: obj ?? "users",
                schema: "public",
                primaryKeyColumns: ["id"],
                columns: [
                  {
                    name: "id",
                    dataType: "int4",
                    nullable: false,
                    isPrimaryKey: true,
                    defaultValue: null,
                  },
                  {
                    name: "name",
                    dataType: "text",
                    nullable: false,
                    isPrimaryKey: false,
                    defaultValue: null,
                  },
                ],
                indexes: [],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (url.includes("/data")) {
          dataRequests.push(url);
          return new Response(
            JSON.stringify({
              columns: ["id", "name"],
              rows: [{ id: 1, name: "Alice" }],
              totalCount: 250,
              page: 1,
              limit: 100,
              executionTimeMs: 3,
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });
      vi.stubGlobal("fetch", fetchMock);

      const server = makePublicServer("postgres");
      const capabilities = getAdapterCapabilities("postgres");

      const { rerender } = render(
        <DataBrowser
          server={server}
          capabilities={capabilities}
          selectedDatabase="app_db"
          selectedObject={{ name: "users", schema: "public", type: "table" }}
        />
      );

      // Wait for initial users fetch
      await waitFor(() => {
        expect(dataRequests.length).toBeGreaterThanOrEqual(1);
      });

      // Apply filter, sorting, and move to page 2
      const filterInput = screen.getByPlaceholderText(
        "Quick filter across columns..."
      );
      fireEvent.change(filterInput, { target: { value: "alice" } });
      fireEvent.click(screen.getByRole("button", { name: "Filter" }));

      await waitFor(() => {
        expect(
          dataRequests.some((u) => u.includes("filter=alice"))
        ).toBe(true);
      });

      fireEvent.click(screen.getByRole("button", { name: "id" }));
      await waitFor(() => {
        expect(
          dataRequests.some((u) => u.includes("sortBy=id"))
        ).toBe(true);
      });

      fireEvent.click(screen.getByRole("button", { name: /Next/i }));
      await waitFor(() => {
        expect(
          dataRequests.some((u) => u.includes("page=2"))
        ).toBe(true);
      });

      // Clear recorded URLs, then switch selectedObject to "orders"
      dataRequests.length = 0;

      rerender(
        <DataBrowser
          server={server}
          capabilities={capabilities}
          selectedDatabase="app_db"
          selectedObject={{ name: "orders", schema: "public", type: "table" }}
        />
      );

      await waitFor(() => {
        expect(dataRequests.length).toBeGreaterThanOrEqual(1);
      });
      // Give any potential stale-state effect cycle a chance to fire
      await new Promise((resolve) => setTimeout(resolve, 40));

      const ordersRequests = dataRequests.filter((u) =>
        u.includes("objectName=orders")
      );
      expect(ordersRequests).toHaveLength(1);

      const params = new URL(ordersRequests[0], "http://localhost").searchParams;
      expect(params.get("page")).toBe("1");
      expect(params.get("sortBy")).toBeNull();
      expect(params.get("filter")).toBeNull();
    });
  });
});
