import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { EditModelsDialog } from "./";

afterEach(() => {
  bridge.reset();
  document.body.replaceChildren();
  localStorage.clear();
});

const prefs: Prefs = {
  ...DEFAULT_PREFS,
  agent: { ...DEFAULT_PREFS.agent, modelIds: { openai: "alpha" } },
};

function checkbox(name: string) {
  const box = document.querySelector<HTMLElement>(
    `[aria-label="Show ${name} in Model Pickers"]`,
  );
  if (!box) throw new Error(`Missing ${name}`);
  return box;
}

function button(label: string) {
  const match = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing ${label}`);
  return match;
}

it("keeps the default model on and saves only the provider it edits", async () => {
  const saved: Array<unknown> = [];
  const closed = Promise.withResolvers<void>();
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "settings.setPrefs": (patch) => {
        saved.push(patch?.agent?.visibleModelIds);
        return { ok: true as const, prefs };
      },
      "agent.keys": () => [
        { provider: "openai", hasKey: true, enabled: true, masked: "sk-…" },
      ],
      "agent.listModels": () => ({
        ok: true,
        models: [
          { id: "alpha", name: "Alpha" },
          { id: "beta", name: "Beta" },
          { id: "gamma", name: "Gamma", available: false },
          { id: "delta", name: "Delta", deprecated: true },
        ],
      }),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <EditModelsDialog
          provider="openai"
          providerName="OpenAI"
          onClose={() => closed.resolve()}
        />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(checkbox("Beta")).toBeTruthy());

  expect(document.body.textContent).toContain(
    "Choose which OpenAI models your fish can pick.",
  );
  expect(checkbox("Alpha").getAttribute("aria-checked")).toBe("true");
  expect(checkbox("Alpha").hasAttribute("data-disabled")).toBe(true);
  expect(document.body.textContent).toContain("Default");
  expect(checkbox("Gamma").getAttribute("aria-checked")).toBe("false");
  expect(document.body.textContent).toContain("Unavailable");
  expect(checkbox("Delta").getAttribute("aria-checked")).toBe("false");
  expect(document.body.textContent).toContain("Deprecated");
  const names = [...document.querySelectorAll("label")].map(
    (row) => row.textContent,
  );
  expect(names.at(-1)).toContain("Delta");

  await act(async () => checkbox("Beta").click());
  expect(checkbox("Beta").getAttribute("aria-checked")).toBe("false");
  await act(async () => button("Save").click());

  await act(async () => closed.promise);
  expect(saved).toEqual([{ openai: ["alpha"] }]);
  await act(async () => root.unmount());
  client.clear();
});

it("shows the saved list while the provider is still answering", async () => {
  localStorage.setItem(
    "pond:provider-models:openai",
    JSON.stringify({ models: [{ id: "saved", name: "Saved Model" }] }),
  );
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "agent.keys": () => [
        { provider: "openai", hasKey: true, enabled: true, masked: "sk-…" },
      ],
      "agent.listModels": () => new Promise(() => {}),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <EditModelsDialog
          provider="openai"
          providerName="OpenAI"
          onClose={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(checkbox("Saved Model")).toBeTruthy());
  await act(async () => root.unmount());
  client.clear();
});
