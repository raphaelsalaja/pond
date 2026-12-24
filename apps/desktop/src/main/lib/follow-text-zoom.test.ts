import { expect, it } from "vitest";
import { followTextZoom } from "./follow-text-zoom";

type ZoomPrefs = { window: { textZoom: number } };

function setup(stored: number) {
  const insertedCss: Array<string> = [];
  const removedKeys: Array<string> = [];
  const listeners = new Set<(prefs: ZoomPrefs) => void>();
  const handlers: Record<string, () => void> = {};
  let destroyed = false;
  let key = 0;
  const contents = {
    isDestroyed: () => destroyed,
    insertCSS: async (css: string) => {
      insertedCss.push(css);
      key += 1;
      return `css-${key}`;
    },
    removeInsertedCSS: async (insertedKey: string) => {
      removedKeys.push(insertedKey);
    },
    on: (event: string, listener: () => void) => {
      handlers[event] = listener;
    },
    once: (event: string, listener: () => void) => {
      handlers[event] = listener;
    },
  };
  followTextZoom(contents, {
    getPrefs: async () => ({ window: { textZoom: stored } }),
    subscribePrefs: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    insertedCss,
    removedKeys,
    listeners,
    load: async () => {
      handlers["did-finish-load"]?.();
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    },
    change: async (textZoom: number) => {
      for (const listener of listeners) listener({ window: { textZoom } });
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    },
    destroy: () => {
      destroyed = true;
      handlers.destroyed?.();
    },
  };
}

it("applies the stored text scale when the page loads", async () => {
  const window = setup(130);
  await window.load();
  expect(window.insertedCss).toEqual([":root { --ds-text-scale: 1.3; }"]);
});

it("replaces the inserted rule as text zoom changes", async () => {
  const window = setup(100);
  await window.load();
  await window.change(125);
  expect(window.removedKeys).toEqual(["css-1"]);
  expect(window.insertedCss).toEqual([
    ":root { --ds-text-scale: 1; }",
    ":root { --ds-text-scale: 1.25; }",
  ]);
});

it("stops listening once the window is destroyed", async () => {
  const window = setup(100);
  window.destroy();
  expect(window.listeners.size).toBe(0);
  await window.change(150);
  expect(window.insertedCss).toEqual([]);
});
