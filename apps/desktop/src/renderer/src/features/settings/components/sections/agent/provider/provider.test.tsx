import { DEFAULT_PREFS } from "@pond/schema";
import { isHTMLTag } from "@pond/ui/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { ProviderConnection } from "./";

function buttonNamed(host: ParentNode, name: string) {
  return Array.from(host.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(name),
  );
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
  expect(host.querySelector('[aria-label="Ollama options"]')).toBeNull();
  expect(host.querySelector('[aria-label="API Key"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Connected"]')).toBeNull();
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
    expect(
      view.host.querySelector('[aria-label="Edit Ollama"]'),
    ).not.toBeNull();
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
    expect(host.querySelector('[aria-label="Connected"]')).not.toBeNull();
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.textContent).not.toContain("saved-key");
    expect(host.querySelector('[aria-label="OpenAI options"]')).toBeNull();
    expect(host.querySelector('[aria-label="Search Models"]')).toBeNull();
    expect(host.querySelector('[aria-label="Enable OpenAI"]')).not.toBeNull();
    const edit = host.querySelector('[aria-label="Edit OpenAI"]');
    if (!isHTMLTag(edit, "button")) {
      throw new Error("Missing Edit");
    }
    await act(async () => edit.click());
    expect(
      host.querySelector('input[type="password"]')?.getAttribute("placeholder"),
    ).toBe("Enter your OpenAI API Key");
    expect(buttonNamed(host, "Save API Key")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("opens the provider API keys page from the card", async () => {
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
    const open = host.querySelector('[aria-label="Open OpenAI"]');
    if (!isHTMLTag(open, "button")) {
      throw new Error("Missing Open");
    }
    await act(async () => open.click());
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
    const remove = view.host.querySelector('[aria-label="Remove OpenAI"]');
    if (!isHTMLTag(remove, "button")) throw new Error("Missing Remove");
    await act(async () => remove.click());
    expect(await toasts.title).toBe("Couldn't Remove OpenAI");
    await vi.waitFor(() => expect(remove.disabled).toBe(false));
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
    const edit = view.host.querySelector('[aria-label="Edit OpenAI"]');
    if (!isHTMLTag(edit, "button")) throw new Error("Missing Edit");
    await act(async () => edit.click());
    const remove = view.host.querySelector('[aria-label="Remove OpenAI"]');
    if (!isHTMLTag(remove, "button")) throw new Error("Missing Remove");
    await act(async () => remove.click());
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
