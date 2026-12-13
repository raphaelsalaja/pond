import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { getPrefsSnapshot, savePrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { ShortcutSettings } from "./";

async function settle() {
  for (let tick = 0; tick < 5; tick++) {
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
  }
}

it("shows editable shortcuts without profile controls or explanatory copy", async () => {
  const writes: Array<string> = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => DEFAULT_PREFS,
      "settings.globalShortcutStatus": () => ({
        enabled: true,
        errors: ["Show Pond is unavailable."],
      }),
      "settings.setPrefs": async () => {
        writes.push("settings.setPrefs");
        throw new Error(
          "Show Pond is unavailable. Your shortcuts were not changed.",
        );
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ShortcutSettings />));
    expect(host.textContent).not.toContain("Eagle uses");
    expect(host.textContent).not.toContain("Global shortcuts work");
    expect(host.querySelector('[aria-label="Shortcut Profile"]')).toBeNull();
    expect(host.textContent).toContain("Show Pond is unavailable.");
    const globalHeading = [...host.querySelectorAll("h2")].find((heading) =>
      heading.textContent?.includes("Global (3)"),
    );
    expect(globalHeading?.parentElement?.textContent).toContain("Show Pond");
    expect(host.textContent).toContain("Navigate (");
    const control = host.querySelector<HTMLInputElement>(
      'input[aria-label="Change Show Pond Shortcut"]',
    );
    if (!control) throw Error("Missing summon shortcut control");
    await act(async () => control.click());
    await act(async () =>
      control.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F12",
          code: "F12",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
        }),
      ),
    );
    expect(writes).toEqual(["settings.setPrefs"]);
    expect(host.textContent).toContain("Your previous shortcut is unchanged.");
    expect(control.value).toBe("Press keys");
    expect(
      getPrefsSnapshot()?.shortcuts.overrides["app.summon"],
    ).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("records keys for the unbound ring shortcut and clears it back to unbound", async () => {
  let prefs: Prefs = DEFAULT_PREFS;
  const saved: Array<Prefs["shortcuts"]["overrides"]> = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "settings.globalShortcutStatus": () => ({ enabled: true, errors: [] }),
      "settings.setPrefs": (input) => {
        const overrides = input?.shortcuts?.overrides ?? {};
        saved.push(overrides);
        prefs = { ...prefs, shortcuts: { ...prefs.shortcuts, overrides } };
        return { ok: true, prefs };
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const field = () =>
    host.querySelector<HTMLInputElement>(
      'input[aria-label="Change Open File To Ring Shortcut"]',
    );
  const clear = () =>
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="Clear Open File To Ring Shortcut"]',
    );
  try {
    await act(async () => root.render(<ShortcutSettings />));
    expect(
      host.querySelector('[id="setting-shortcuts-app.file-ring"]'),
    ).not.toBeNull();
    expect(field()?.value).toBe("");
    expect(field()?.placeholder).toBe("Record Shortcut");
    expect(clear()).toBeNull();
    await act(async () => field()?.click());
    await act(async () =>
      field()?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F12",
          code: "F12",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
        }),
      ),
    );
    await settle();
    expect(saved).toEqual([{ "app.file-ring": "Control+Alt+F12" }]);
    expect(field()?.value).not.toBe("");
    expect(clear()?.textContent).toBe("Clear");
    expect(
      host.querySelector('button[aria-label="Reset Show Pond Shortcut"]'),
    ).toBeNull();
    await act(async () => clear()?.click());
    await settle();
    expect(saved.at(-1)).toEqual({});
    expect(field()?.value).toBe("");
    expect(clear()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("lets Tab leave a shortcut field without recording it", async () => {
  const writes: Array<unknown> = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => DEFAULT_PREFS,
      "settings.globalShortcutStatus": () => ({ enabled: true, errors: [] }),
      "settings.setPrefs": (input) => {
        writes.push(input);
        return { ok: true, prefs: DEFAULT_PREFS };
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ShortcutSettings />));
    const control = host.querySelector<HTMLInputElement>(
      'input[aria-label="Change Show Pond Shortcut"]',
    );
    if (!control) throw Error("Missing summon shortcut control");
    const before = control.value;
    await act(async () => control.focus());
    expect(control.value).toBe("Press keys");

    for (const shiftKey of [false, true]) {
      await act(async () => control.click());
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        code: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => control.dispatchEvent(tab));
      expect(tab.defaultPrevented).toBe(false);
      expect(control.value).toBe(before);
    }

    await act(async () => control.click());
    expect(control.value).toBe("Press keys");
    await act(async () => control.blur());
    expect(control.value).toBe(before);
    await settle();
    expect(writes).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("offers to swap a taken shortcut and saves both sides", async () => {
  let prefs: Prefs = DEFAULT_PREFS;
  const saved: Array<Prefs["shortcuts"]["overrides"]> = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "settings.globalShortcutStatus": () => ({ enabled: true, errors: [] }),
      "settings.setPrefs": (input) => {
        const overrides = input?.shortcuts?.overrides ?? {};
        saved.push(overrides);
        prefs = { ...prefs, shortcuts: { ...prefs.shortcuts, overrides } };
        return { ok: true, prefs };
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const row = (id: string) =>
    host.querySelector(`[id="setting-shortcuts-${id}"]`);
  const swap = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Swap",
    );
  try {
    await act(async () => root.render(<ShortcutSettings />));
    const field = row("save.copy-image")?.querySelector("input");
    if (!field) throw Error("Missing copy image shortcut control");
    const copyUrl = row("save.copy-url")?.querySelector("input")?.value;
    const copyImage = field.value;
    await act(async () => field.click());
    await act(async () =>
      field.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "C",
          code: "KeyC",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      ),
    );
    expect(saved).toEqual([]);
    expect(row("save.copy-image")?.textContent).toContain(
      "Already used by Copy URL. Swap to give Copy URL",
    );
    await act(() =>
      savePrefsSection("shortcuts", { overrides: { "save.open": "Alt+F12" } }),
    );
    await act(async () => swap()?.click());
    await settle();
    expect(saved.at(-1)).toEqual({
      "save.open": "Alt+F12",
      "save.copy-image": "Meta+Shift+C",
      "save.copy-url": expect.any(String),
    });
    expect(field.value).toBe(copyUrl);
    expect(row("save.copy-url")?.querySelector("input")?.value).toBe(copyImage);
    expect(swap()).toBeUndefined();

    const summon = row("app.summon")?.querySelector("input");
    if (!summon) throw Error("Missing summon shortcut control");
    await act(async () => summon.click());
    await act(async () =>
      summon.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "C",
          code: "KeyC",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      ),
    );
    expect(row("app.summon")?.textContent).toContain(
      "Choose another shortcut.",
    );
    expect(swap()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
