import type { ApiTokenInfo } from "@pond/schema/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { CreateTokenDialog } from "./create-dialog";
import { LocalApiSection } from "./index";

const RUNNING = { running: true, port: 41_610, host: "127.0.0.1" } as const;

const TOKEN: ApiTokenInfo = {
  id: "t1",
  name: "Alfred workflow",
  scopes: ["search"],
  createdAt: 0,
  lastUsedAt: null,
};

async function settle() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        {node}
      </QueryClientProvider>,
    ),
  );
  await settle();
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (entry) => entry.textContent === label,
  );
  if (!found) throw new Error(`Missing ${label} button`);
  return found;
}

function statusLine(host: HTMLElement) {
  return host.querySelector('[class*="item-description"]');
}

it("says where the Local API listens and counts its tokens", async () => {
  bridge.use({
    query: {
      "api.status": () => RUNNING,
      "apiTokens.list": () => ({
        tokens: [TOKEN, { ...TOKEN, id: "t2", name: "Raycast" }],
      }),
    },
  });
  const view = await render(<LocalApiSection />);
  try {
    expect(statusLine(view.host)?.hasAttribute("data-error")).toBe(false);
    expect(statusLine(view.host)?.textContent).toBe(
      "Running on 127.0.0.1:41610",
    );
    expect(view.host.textContent).toContain("2 Tokens");
    expect(view.host.textContent).toContain("Never used · Search");
    expect(
      view.host.querySelector('[aria-label="Raycast Actions"]'),
    ).not.toBeNull();
  } finally {
    await view.unmount();
  }
});

it("shows one row with Turn On instead of tokens while the Local API is off", async () => {
  let running = false;
  bridge.use({
    query: {
      "api.status": () =>
        running
          ? RUNNING
          : {
              running: false,
              error: "Another app is using port 41610.",
            },
      "api.restart": () => {
        running = true;
        return { ok: true, port: 41_610 };
      },
      "apiTokens.list": () => ({ tokens: [TOKEN] }),
    },
  });
  const view = await render(<LocalApiSection />);
  try {
    expect(view.host.textContent).toContain("Local API Is Off");
    expect(statusLine(view.host)?.hasAttribute("data-error")).toBe(true);
    expect(statusLine(view.host)?.textContent).toBe(
      "Another app is using port 41610. Apps on this computer can't reach your library.",
    );
    expect(view.host.textContent).not.toContain("Alfred workflow");
    expect(view.host.textContent).not.toContain("New Token");
    await act(async () => button("Turn On").click());
    await settle();
    expect(window.pond.query).toHaveBeenCalledWith("api.restart", {});
    expect(statusLine(view.host)?.hasAttribute("data-error")).toBe(false);
    expect(view.host.textContent).toContain("Alfred workflow");
  } finally {
    await view.unmount();
  }
});

it("says so when the Local API won't turn on", async () => {
  bridge.use({
    query: {
      "api.status": () => ({ running: false, error: null }),
      "api.restart": () => ({
        ok: false,
        error: "Pond couldn't start the Local API.",
      }),
    },
  });
  const add = vi.spyOn(toastManager, "add");
  const view = await render(<LocalApiSection />);
  try {
    expect(statusLine(view.host)?.hasAttribute("data-error")).toBe(false);
    expect(statusLine(view.host)?.textContent).toBe(
      "Apps on this computer can't reach your library.",
    );
    await act(async () => button("Turn On").click());
    await settle();
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't Turn On the Local API",
        description: "Pond couldn't start the Local API.",
      }),
    );
  } finally {
    add.mockRestore();
    await view.unmount();
  }
});

it("says the tokens didn't load instead of claiming there are none", async () => {
  let fail = true;
  bridge.use({
    query: {
      "api.status": () => RUNNING,
      "apiTokens.list": () => {
        if (fail) throw new Error("IPC closed");
        return {
          tokens: [TOKEN],
        };
      },
    },
  });
  const view = await render(<LocalApiSection />);
  try {
    expect(view.host.textContent).toContain("Couldn't Load Tokens");
    expect(view.host.textContent).not.toContain("No Tokens");
    fail = false;
    await act(async () => button("Try Again").click());
    await settle();
    expect(view.host.textContent).toContain("Alfred workflow");
    expect(view.host.textContent).not.toContain("Couldn't Load Tokens");
  } finally {
    await view.unmount();
  }
});

it("says so when the new token can't be copied", async () => {
  bridge.use({
    query: {
      "apiTokens.create": () => ({ token: "pond_secret", info: TOKEN }),
      "clipboard.writeText": () => {
        throw new Error("IPC closed");
      },
    },
  });
  const view = await render(
    <CreateTokenDialog onCreated={async () => {}} onClose={() => {}} />,
  );
  try {
    const name = document.querySelector<HTMLInputElement>("input");
    const form = document.querySelector("form");
    if (!name || !form) throw new Error("Missing token form");
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setValue?.call(name, "Alfred workflow");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    await settle();
    await act(async () => button("Copy Token").click());
    await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't copy the token. Select it and copy it instead.",
    );
    expect(button("Copy Token")).toBeTruthy();
  } finally {
    await view.unmount();
  }
});
