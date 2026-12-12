import { DEFAULT_PREFS } from "@pond/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { McpSection } from "./index";

/** Runs first: prefs load once per file, and this test needs them still loading. */
it("keeps the access switches off limits until settings load", async () => {
  const prefs = Promise.withResolvers<typeof DEFAULT_PREFS>();
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs.promise,
      "fishMcp.list": () => [],
      "agent.mcpSnippet": () => {
        throw new Error("Snippet unavailable");
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider
          client={
            new QueryClient({
              defaultOptions: { queries: { retry: false } },
            })
          }
        >
          <McpSection />
        </QueryClientProvider>,
      ),
    );
    const switches = () =>
      [...host.querySelectorAll('[role="switch"]')].map((toggle) =>
        toggle.hasAttribute("data-disabled"),
      );
    expect(switches()).toEqual([true, true, true, true]);
    await act(async () => prefs.resolve(DEFAULT_PREFS));
    expect(switches()).toEqual([false, false, false, false]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("shows all setup hosts without detecting installs or expanding a disclosure", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => DEFAULT_PREFS,
      "fishMcp.list": () => [],
      "agent.mcpSnippet": () => {
        throw new Error("Snippet unavailable");
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider
          client={
            new QueryClient({
              defaultOptions: { queries: { retry: false } },
            })
          }
        >
          <McpSection />
        </QueryClientProvider>,
      ),
    );
    expect(host.textContent).toContain("Search Saves");
    /** Agents can't write memory until the person turns it on. */
    expect(
      host
        .querySelector('[aria-label="Write Memory"]')
        ?.getAttribute("aria-checked"),
    ).toBe("false");
    expect(host.textContent).toContain("Cursor");
    expect(host.textContent).toContain("Claude Code");
    expect(host.textContent).toContain("OpenAI Codex");
    expect(host.textContent).toContain("Gemini CLI");
    expect(host.textContent).toContain("OpenCode");
    expect(host.textContent).toContain("Claude Desktop");
    expect(host.textContent).toContain("VS Code");
    expect(host.textContent).not.toContain("More Agents");
    expect(host.textContent).not.toContain("Advanced");
    expect(host.textContent).not.toContain("Installed on this Mac");
    expect(host.textContent).not.toContain("Agents unavailable");
    expect(host.textContent).toContain("Other");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("says what connected apps can do and which clients use Pond", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => DEFAULT_PREFS,
      "fishMcp.list": () => [],
      "agent.mcpSnippet": () => {
        throw new Error("Snippet unavailable");
      },
      "agent.mcpClients": () => ({
        clients: [
          { id: "cursor", installed: true, connected: true },
          { id: "claude-desktop", installed: true, connected: false },
        ],
      }),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider
          client={
            new QueryClient({
              defaultOptions: { queries: { retry: false } },
            })
          }
        >
          <McpSection />
        </QueryClientProvider>,
      ),
    );
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
    const [card] = host.querySelectorAll("[data-status]");
    expect(card?.getAttribute("data-status")).toBe("on");
    expect(card?.textContent).toBe("On · Apps can search, open, and export");
    expect(host.textContent).toContain("8 Clients");
    expect(host.textContent).toContain("Settings");
    expect(host.textContent).toContain(
      "Apps pick up changes the next time they connect.",
    );

    const cursor = host.querySelector('[aria-label="Cursor Actions"]');
    expect(cursor).not.toBeNull();
    expect(host.querySelector('[aria-label="Set Up Cursor"]')).toBeNull();
    expect(
      host.querySelector('[aria-label="Set Up Claude Desktop"]'),
    ).not.toBeNull();
    const statuses = [...host.querySelectorAll("[data-status]")].map(
      (line) => `${line.getAttribute("data-status")}:${line.textContent}`,
    );
    expect(statuses).toContain("on:Connected");
    expect(statuses).toContain("off:Not connected");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
