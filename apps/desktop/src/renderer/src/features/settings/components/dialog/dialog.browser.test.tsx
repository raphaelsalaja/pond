import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS_SECTION,
  openSettings,
  rememberSettingsSection,
} from "@/shared/lib/open-settings";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { SettingsDialog } from "./index";

afterEach(() => {
  settingsDialog.close();
  rememberSettingsSection(DEFAULT_SETTINGS_SECTION);
});

async function render() {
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
        <SettingsDialog />
      </QueryClientProvider>,
    ),
  );
  return {
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function dialog() {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function heading() {
  return dialog()?.querySelector("h1")?.textContent ?? null;
}

it("opens on the page asked for and switches pages from its sidebar", async () => {
  const view = await render();
  try {
    expect(dialog()).toBeNull();
    await act(async () => openSettings("shortcuts"));
    /** The first page loads lazily, which takes over a second on CI's Windows runners. */
    await vi.waitFor(() => expect(heading()).toBe("Hotkeys"), {
      timeout: 5000,
    });
    const current = dialog()?.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe("Hotkeys");

    const appearance = [...(dialog()?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Appearance",
    );
    if (!appearance) throw new Error("Missing Appearance in the sidebar");
    await act(async () => appearance.click());
    await vi.waitFor(() => expect(heading()).toBe("Appearance"));
  } finally {
    await view.unmount();
  }
});

it("closes with Escape and the close button", async () => {
  const view = await render();
  try {
    await act(async () => openSettings("shortcuts"));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await vi.waitFor(() => expect(settingsDialog.get().open).toBe(false));

    await act(async () => openSettings("shortcuts"));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    const close = dialog()?.querySelector<HTMLButtonElement>(
      'button[aria-label="Close"]',
    );
    if (!close) throw new Error("Missing Close button");
    await act(async () => close.click());
    await vi.waitFor(() => expect(settingsDialog.get().open).toBe(false));
  } finally {
    await view.unmount();
  }
});
