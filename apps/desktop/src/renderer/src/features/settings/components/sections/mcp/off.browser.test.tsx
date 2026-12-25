import { DEFAULT_PREFS } from "@pond/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { McpSection } from "./index";

const OFF = {
  ...DEFAULT_PREFS,
  agent: {
    ...DEFAULT_PREFS.agent,
    mcpOpen: false,
    mcpAccess: {
      defaults: DEFAULT_PREFS.agent.mcpAccess.defaults,
      libraries: {
        fonts: { search: false, export: false, remember: false, edit: false },
      },
    },
  },
};

async function settle() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

it("shows one row with Turn On instead of the clients while every access is off", async () => {
  bridge.use({
    libraryId: () => "fonts",
    query: {
      "library.info": () => ({
        path: "/Fonts.pond",
        name: "Fonts",
        icon: null,
        mark: null,
        accent: null,
      }),
      "settings.getPrefs": () => OFF,
      "settings.setPrefs": () => ({
        ok: true,
        prefs: {
          ...OFF,
          agent: {
            ...OFF.agent,
            mcpOpen: true,
            mcpAccess: DEFAULT_PREFS.agent.mcpAccess,
          },
        },
      }),
      "fishMcp.list": () => [],
      "agent.mcpClients": () => ({ clients: [] }),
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
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <McpSection />
        </QueryClientProvider>,
      ),
    );
    await settle();
    const card = () => host.querySelector('[class*="item-description"]');
    expect(host.textContent).toContain("Applies to Fonts on this computer.");
    expect(host.textContent).toContain("MCP Is Off");
    expect(card()?.hasAttribute("data-error")).toBe(false);
    expect(card()?.textContent).toBe(
      "Apps on this computer can't use your library.",
    );
    expect(host.textContent).not.toContain("Clients");
    expect(host.querySelector('[aria-label="Cursor Actions"]')).toBeNull();

    const edit = host.querySelector('[aria-label="Edit Library"]');
    expect(edit?.hasAttribute("data-disabled")).toBe(true);
    expect(host.textContent).toContain("Turn on Search Saves");
    const turnOn = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Turn On",
    );
    if (!turnOn) throw new Error("Missing Turn On button");
    await act(async () => turnOn.click());
    await settle();
    expect(window.pond.query).toHaveBeenCalledWith("settings.setPrefs", {
      agent: {
        mcpOpen: true,
        mcpAccess: {
          defaults: DEFAULT_PREFS.agent.mcpAccess.defaults,
          libraries: { fonts: DEFAULT_PREFS.agent.mcpAccess.defaults },
        },
      },
    });
    expect(card()?.hasAttribute("data-error")).toBe(false);
    expect(host.textContent).toContain("8 Clients");
    expect(edit?.hasAttribute("data-disabled")).toBe(false);
    expect(edit?.getAttribute("aria-checked")).toBe("false");
    expect(
      host
        .querySelector('[aria-label="Write Memory"]')
        ?.getAttribute("aria-checked"),
    ).toBe("false");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
