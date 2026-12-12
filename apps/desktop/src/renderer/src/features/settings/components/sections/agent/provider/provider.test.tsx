import { DEFAULT_PREFS } from "@pond/schema";
import { isHTMLElement, isHTMLTag } from "@pond/ui/dom";
import type { AssistantProvider } from "@shared/assistant";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { connectionStatus, ProviderConnection } from "./";

function buttonNamed(host: ParentNode, name: string) {
  return Array.from(host.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(name),
  );
}

async function click(element: Element | null | undefined, name: string) {
  if (!isHTMLElement(element)) throw new Error(`Missing ${name}`);
  await act(async () => element.click());
}

/** Opens a row's ••• menu and picks one of its items. */
async function pickFromMenu(host: ParentNode, provider: string, label: string) {
  await click(
    host.querySelector(`[aria-label="More ${provider} Actions"]`),
    `More ${provider} Actions`,
  );
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((element) => element.textContent === label);
  await click(item, label);
}

function statusLine(host: ParentNode) {
  return host.querySelector("[data-status]");
}

async function renderLocalProvider(onRefresh: () => Promise<void>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ProviderConnection
          catalog={{ id: "ollama", provider: "Ollama", needsKey: false }}
          row={undefined}
          agent={DEFAULT_PREFS.agent}
          onPatchAgent={() => {}}
          onRefresh={onRefresh}
        />
      </QueryClientProvider>,
    ),
  );
  expect(host.querySelector("form")).toBeNull();
  expect(statusLine(host)?.textContent).toBe("Not connected");
  expect(statusLine(host)?.getAttribute("data-status")).toBe("off");
  expect(host.querySelector('[aria-label="Enable Ollama"]')).toBeNull();
  await click(buttonNamed(host, "Connect"), "Connect");
  expect(host.querySelector('[aria-label="API Key"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Custom model ID"]')).toBeNull();
  const save = buttonNamed(host, "Save");
  if (!isHTMLTag(save, "button")) {
    throw new Error("Missing Save");
  }
  await act(async () => save.click());
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("connects a local provider from Save", async () => {
  let refreshed = false;
  bridge.use({
    query: {
      "agent.saveKey": () => ({ ok: true }),
      "agent.listModels": () => ({ ok: true, models: [] }),
    },
  });
  const view = await renderLocalProvider(async () => {
    refreshed = true;
  });
  try {
    expect(window.pond.query).toHaveBeenCalledWith(
      "agent.saveKey",
      expect.anything(),
    );
    expect(refreshed).toBe(true);
    await vi.waitFor(() => {
      expect(view.host.querySelector('input[type="password"]')).toBeNull();
    });
  } finally {
    await view.unmount();
  }
});

it("keeps the form open with the reason a local provider failed to connect", async () => {
  let refreshed = false;
  bridge.use({
    query: {
      "agent.saveKey": () => ({ ok: false, error: "Connection refused" }),
      "agent.listModels": () => ({ ok: true, models: [] }),
    },
  });
  const view = await renderLocalProvider(async () => {
    refreshed = true;
  });
  try {
    expect(window.pond.query).toHaveBeenCalledWith(
      "agent.saveKey",
      expect.anything(),
    );
    expect(refreshed).toBe(false);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Connection refused",
    );
    expect(view.host.querySelector('input[type="password"]')).not.toBeNull();
  } finally {
    await view.unmount();
  }
});

it("hides a saved credential until Edit reopens the form", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ProviderConnection
            catalog={{
              id: "openai",
              provider: "OpenAI",
              needsKey: true,
              setupUrl: "https://platform.openai.com/api-keys",
            }}
            row={{
              provider: "openai",
              hasKey: true,
              masked: "saved-key",
              enabled: true,
            }}
            agent={DEFAULT_PREFS.agent}
            onPatchAgent={async () => {}}
            onRefresh={async () => {}}
          />
        </QueryClientProvider>,
      ),
    );
    expect(host.querySelector("h3")?.textContent).toBe("OpenAI");
    expect(statusLine(host)?.textContent).toBe("Connected with an API key");
    expect(statusLine(host)?.getAttribute("data-status")).toBe("on");
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.textContent).not.toContain("saved-key");
    expect(buttonNamed(host, "Connect")).toBeUndefined();
    expect(host.querySelector('[aria-label="Search Models"]')).toBeNull();
    expect(host.querySelector('[aria-label="Enable OpenAI"]')).not.toBeNull();
    await pickFromMenu(host, "OpenAI", "Edit Connection");
    expect(
      host.querySelector('input[type="password"]')?.getAttribute("placeholder"),
    ).toBe("Enter your OpenAI API Key");
    expect(buttonNamed(host, "Save API Key")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("opens the provider API keys page from the row's menu", async () => {
  const opened: Array<string> = [];
  bridge.use({
    openExternal: async (url) => {
      opened.push(url);
      return { ok: true };
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ProviderConnection
            catalog={{
              id: "openai",
              provider: "OpenAI",
              needsKey: true,
              setupUrl: "https://platform.openai.com/api-keys",
            }}
            row={undefined}
            agent={DEFAULT_PREFS.agent}
            onPatchAgent={() => {}}
            onRefresh={async () => {}}
          />
        </QueryClientProvider>,
      ),
    );
    await pickFromMenu(host, "OpenAI", "Open OpenAI");
    expect(opened).toEqual(["https://platform.openai.com/api-keys"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("asks Azure for a resource name", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ProviderConnection
            catalog={{ id: "azure", provider: "Azure", needsKey: true }}
            row={undefined}
            agent={DEFAULT_PREFS.agent}
            onPatchAgent={() => {}}
            onRefresh={async () => {}}
          />
        </QueryClientProvider>,
      ),
    );
    await click(buttonNamed(host, "Connect"), "Connect");
    expect(
      host
        .querySelector('input[aria-label="Resource Name"]')
        ?.getAttribute("placeholder"),
    ).toBe("Resource Name");
    expect(host.querySelector('input[aria-label="API Base URL"]')).toBeNull();
    expect(buttonNamed(host, "Save API Key")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

async function renderConnectedOpenAI() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ProviderConnection
          catalog={{ id: "openai", provider: "OpenAI", needsKey: true }}
          row={{
            provider: "openai",
            hasKey: true,
            masked: "saved-key",
            enabled: true,
          }}
          agent={DEFAULT_PREFS.agent}
          onPatchAgent={async () => {}}
          onRefresh={async () => {}}
        />
      </QueryClientProvider>,
    ),
  );
  expect(host.querySelector("form")).toBeNull();
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const NoticeSchema = z.object({ title: z.string() });

function watchToasts() {
  const shown = Promise.withResolvers<string>();
  const onNotice = (event: Event) => {
    const notice = NoticeSchema.safeParse("detail" in event && event.detail);
    if (notice.success) shown.resolve(notice.data.title);
  };
  window.addEventListener("pond:notification", onNotice);
  return {
    title: shown.promise,
    stop: () => window.removeEventListener("pond:notification", onNotice),
  };
}

it("raises a toast when turning off a provider fails with its form closed", async () => {
  bridge.use({
    query: { "agent.setKeyEnabled": () => ({ ok: false, error: "Locked" }) },
  });
  const toasts = watchToasts();
  const view = await renderConnectedOpenAI();
  try {
    const toggle = view.host.querySelector<HTMLElement>(
      '[aria-label="Enable OpenAI"]',
    );
    if (!toggle) throw new Error("Missing switch");
    await act(async () => toggle.click());
    expect(await toasts.title).toBe("Couldn't Turn Off OpenAI");
    expect(view.host.querySelector("form")).toBeNull();
  } finally {
    toasts.stop();
    await view.unmount();
  }
});

it("raises a toast when removing a provider fails with its form closed", async () => {
  bridge.use({
    query: {
      "agent.removeKey": () => {
        throw new Error("Keychain locked");
      },
    },
  });
  const toasts = watchToasts();
  const view = await renderConnectedOpenAI();
  try {
    await pickFromMenu(view.host, "OpenAI", "Remove");
    expect(await toasts.title).toBe("Couldn't Remove OpenAI");
    expect(view.host.querySelector("form")).toBeNull();
    await vi.waitFor(() => {
      expect(
        view.host
          .querySelector('[aria-label="Enable OpenAI"]')
          ?.hasAttribute("data-disabled"),
      ).toBe(false);
    });
  } finally {
    toasts.stop();
    await view.unmount();
  }
});

it("keeps a remove failure inside the open form", async () => {
  bridge.use({
    query: { "agent.removeKey": () => ({ ok: false, error: "Locked" }) },
  });
  const add = vi.spyOn(toastManager, "add");
  const view = await renderConnectedOpenAI();
  try {
    await pickFromMenu(view.host, "OpenAI", "Edit Connection");
    await pickFromMenu(view.host, "OpenAI", "Remove");
    await vi.waitFor(() => {
      expect(view.host.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't remove provider. Try again.",
      );
    });
    expect(add).not.toHaveBeenCalled();
  } finally {
    add.mockRestore();
    await view.unmount();
  }
});

function row(provider: AssistantProvider, masked: string | null) {
  return { provider, hasKey: masked !== null, masked, enabled: true };
}

it("describes how each provider is connected", () => {
  expect(connectionStatus("openai", undefined, undefined)).toEqual({
    tone: "off",
    text: "Not connected",
  });
  expect(connectionStatus("openai", row("openai", null), undefined)).toEqual({
    tone: "off",
    text: "Not connected",
  });
  expect(
    connectionStatus("openai", row("openai", "sk-a…xyz1"), undefined),
  ).toEqual({ tone: "on", text: "Connected with an API key" });
  expect(
    connectionStatus(
      "openai",
      { ...row("openai", "sk-a…xyz1"), enabled: false },
      undefined,
    ),
  ).toEqual({ tone: "off", text: "Turned off" });
  expect(
    connectionStatus(
      "ollama",
      row("ollama", "local"),
      "http://localhost:11434/v1",
    ),
  ).toEqual({ tone: "on", text: "Connected to localhost:11434" });
  expect(
    connectionStatus("lmstudio", row("lmstudio", "local"), "studio.lan"),
  ).toEqual({ tone: "on", text: "Connected to studio.lan" });
  expect(connectionStatus("ollama", row("ollama", "local"), undefined)).toEqual(
    { tone: "on", text: "Connected" },
  );
  expect(connectionStatus("apple", row("apple", "local"), undefined)).toEqual({
    tone: "on",
    text: "Runs on this Mac",
  });
  expect(connectionStatus("codex", row("codex", "local"), undefined)).toEqual({
    tone: "on",
    text: "Uses your ChatGPT plan",
  });
  expect(
    connectionStatus("claude-code", row("claude-code", "local"), undefined),
  ).toEqual({ tone: "on", text: "Uses your Claude plan" });
});

async function renderUnconnected(
  catalog: Parameters<typeof ProviderConnection>[0]["catalog"],
  opened = false,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ProviderConnection
          catalog={catalog}
          row={undefined}
          agent={DEFAULT_PREFS.agent}
          onPatchAgent={async () => {}}
          onRefresh={async () => {}}
          opened={opened}
        />
      </QueryClientProvider>,
    ),
  );
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("offers Sign In for a subscription that isn't connected", async () => {
  const view = await renderUnconnected({
    id: "codex",
    provider: "Codex",
    needsKey: false,
  });
  try {
    expect(buttonNamed(view.host, "Connect")).toBeUndefined();
    await click(buttonNamed(view.host, "Sign In"), "Sign In");
    expect(view.host.textContent).toContain("codex login");
    expect(buttonNamed(view.host, "Sign In")).toBeUndefined();
  } finally {
    await view.unmount();
  }
});

it("closes the form on Cancel when Connect opened it", async () => {
  bridge.use({ query: { "agent.removeKey": () => ({ ok: true }) } });
  const view = await renderUnconnected({
    id: "openai",
    provider: "OpenAI",
    needsKey: true,
  });
  try {
    await click(buttonNamed(view.host, "Connect"), "Connect");
    await click(buttonNamed(view.host, "Cancel"), "Cancel");
    expect(window.pond.query).not.toHaveBeenCalledWith(
      "agent.removeKey",
      expect.anything(),
    );
    expect(buttonNamed(view.host, "Connect")).not.toBeUndefined();
  } finally {
    await view.unmount();
  }
});

it("takes a just-added provider back off the list on Cancel", async () => {
  bridge.use({ query: { "agent.removeKey": () => ({ ok: true }) } });
  const view = await renderUnconnected(
    { id: "openai", provider: "OpenAI", needsKey: true },
    true,
  );
  try {
    expect(view.host.querySelector('input[type="password"]')).not.toBeNull();
    await click(buttonNamed(view.host, "Cancel"), "Cancel");
    expect(window.pond.query).toHaveBeenCalledWith("agent.removeKey", {
      provider: "openai",
    });
  } finally {
    await view.unmount();
  }
});
