import type {
  FishMcpServerConfig,
  FishMcpServerStatus,
} from "@shared/fish-mcp-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { FishServersSection } from "./index";
import { ServerDialog } from "./server-dialog";

const github: FishMcpServerConfig = {
  id: "s1",
  name: "github",
  transport: "stdio",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-github"],
  enabled: true,
  secretNames: ["GITHUB_TOKEN"],
  toolAccess: {},
};

function stubPond(list: Array<FishMcpServerStatus>) {
  bridge.use({
    query: {
      "fishMcp.list": () => list,
      "fishMcp.save": () => {
        const [saved] = list;
        if (!saved) {
          throw new Error("No server to save");
        }
        return saved;
      },
    },
  });
}

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>{node}</QueryClientProvider>,
    ),
  );
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("shows an empty list", async () => {
  stubPond([]);
  const view = await render(<FishServersSection />);
  try {
    expect(view.host.textContent).toContain("Tools for Fish");
    expect(view.host.textContent).toContain("No Servers");
  } finally {
    await view.unmount();
  }
});

it("says the list didn't load instead of claiming there are no servers", async () => {
  let fail = true;
  bridge.use({
    query: {
      "fishMcp.list": () => {
        if (fail) throw new Error("IPC closed");
        return [{ server: github, state: "idle", tools: [] }];
      },
    },
  });
  const view = await render(<FishServersSection />);
  try {
    expect(view.host.textContent).toContain("Couldn't Load Servers");
    expect(view.host.textContent).not.toContain("No Servers");
    const retry = [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Try Again",
    );
    if (!retry) {
      throw new Error("Missing Try Again button");
    }
    fail = false;
    await act(async () => retry.click());
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
    expect(view.host.textContent).toContain("github");
    expect(view.host.textContent).not.toContain("Couldn't Load Servers");
  } finally {
    await view.unmount();
  }
});

it("shows a failed server's error and a connected server's tool count", async () => {
  stubPond([
    {
      server: github,
      state: "failed",
      error: "spawn npx ENOENT",
      tools: [],
    },
    {
      server: { ...github, id: "s2", name: "linear" },
      state: "connected",
      tools: [
        {
          name: "list_issues",
          description: "",
          readOnlyHint: true,
          access: "review",
        },
      ],
    },
  ]);
  const view = await render(<FishServersSection />);
  try {
    const error = view.host.querySelector("[data-error]");
    expect(error?.textContent).toBe("spawn npx ENOENT");
    expect(view.host.textContent).toContain("Connected, 1 tool");
    expect(view.host.textContent).toContain("2 Servers");
    expect(
      [...view.host.querySelectorAll('[class*="item-description"]')].map(
        (line) => line.hasAttribute("data-error"),
      ),
    ).toEqual([true, false]);
  } finally {
    await view.unmount();
  }
});

it("turns a server off without sending secrets", async () => {
  stubPond([{ server: github, state: "idle", tools: [] }]);
  const view = await render(<FishServersSection />);
  try {
    const toggle = view.host.querySelector<HTMLElement>('[role="switch"]');
    if (!toggle) {
      throw new Error("Missing server switch");
    }
    await act(async () => toggle.click());
    expect(window.pond.query).toHaveBeenCalledWith("fishMcp.save", {
      server: { ...github, enabled: false },
      secrets: {},
    });
  } finally {
    await view.unmount();
  }
});

it("explains an invalid name instead of saving", async () => {
  stubPond([]);
  const view = await render(
    <ServerDialog onClose={() => {}} onSaved={() => {}} />,
  );
  try {
    const form = document.querySelector("form");
    if (!form) {
      throw new Error("Missing server form");
    }
    await act(async () => form.requestSubmit());
    expect(document.body.textContent).toContain(
      "Use lowercase letters, numbers, and dashes.",
    );
    expect(window.pond.query).not.toHaveBeenCalledWith(
      "fishMcp.save",
      expect.anything(),
    );
  } finally {
    await view.unmount();
  }
});

it("never renders a saved secret's value when editing", async () => {
  stubPond([{ server: github, state: "idle", tools: [] }]);
  const view = await render(
    <ServerDialog initial={github} onClose={() => {}} onSaved={() => {}} />,
  );
  try {
    const value = document.querySelector<HTMLInputElement>(
      'input[type="password"]',
    );
    expect(value?.value).toBe("");
    expect(value?.placeholder).toBe("Saved");
    expect(
      document.querySelector<HTMLInputElement>('input[value="GITHUB_TOKEN"]'),
    ).not.toBeNull();
  } finally {
    await view.unmount();
  }
});
