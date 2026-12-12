import { MCP_HOST_CATALOG } from "@shared/mcp-hosts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { HostPopover } from "./index";

const SNIPPET = {
  command: "/Applications/Pond.app/Contents/MacOS/Pond",
  args: ["--mcp"],
  json: '{ "mcpServers": { "pond": {} } }',
  app: "Pond",
};

function catalogHost(id: string) {
  const host = MCP_HOST_CATALOG.find((entry) => entry.id === id);
  if (!host) throw new Error(`Missing ${id} in the host catalog`);
  return host;
}

async function settle() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

async function open(id: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const definition = catalogHost(id);
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <HostPopover host={definition} />
      </QueryClientProvider>,
    ),
  );
  const trigger = host.querySelector<HTMLElement>(
    `[aria-label="Set Up ${definition.name}"]`,
  );
  if (!trigger) throw new Error("Missing popover trigger");
  await act(async () => trigger.click());
  await settle();
  return {
    button(label: string) {
      const found = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      if (!found) throw new Error(`Missing ${label} button`);
      return found;
    },
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("says so when the clipboard refuses the config", async () => {
  bridge.use({
    query: {
      "agent.mcpSnippet": () => SNIPPET,
      "clipboard.writeText": () => ({
        ok: false,
        error: "Couldn't copy to the clipboard.",
      }),
    },
  });
  const add = vi.spyOn(toastManager, "add");
  const view = await open("other");
  try {
    const copy = view.button("Copy");
    await act(async () => copy.click());
    await settle();
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't Copy the Config",
        description: "Couldn't copy to the clipboard.",
      }),
    );
    expect(copy.textContent).toBe("Copy");
  } finally {
    await view.unmount();
  }
});

it("says so when a setup command can't be copied", async () => {
  bridge.use({
    query: {
      "agent.mcpSnippet": () => SNIPPET,
      "clipboard.writeText": () => {
        throw new Error("IPC closed");
      },
    },
  });
  const add = vi.spyOn(toastManager, "add");
  const view = await open("claude-code");
  try {
    const [copy] = [...document.querySelectorAll("button")].filter(
      (button) => button.textContent === "Copy",
    );
    if (!copy) throw new Error("Missing command Copy button");
    await act(async () => copy.click());
    await settle();
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't Copy the Command" }),
    );
  } finally {
    await view.unmount();
  }
});

it("says so when the install link doesn't open", async () => {
  bridge.use({
    query: {
      "agent.mcpSnippet": () => SNIPPET,
      "agent.openMcpInstall": () => {
        throw new Error("No app handles cursor://");
      },
    },
  });
  const add = vi.spyOn(toastManager, "add");
  const view = await open("cursor");
  try {
    await act(async () => view.button("Add to Cursor").click());
    await settle();
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't Add Pond to Cursor",
        description:
          "Pond couldn't open the install link. Copy the config instead.",
      }),
    );
  } finally {
    await view.unmount();
  }
});
