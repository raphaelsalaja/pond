import { expect, it } from "vitest";
import { followTextSize } from "./follow-text-size";

type TextSizePrefs = { window: { textSize: number } };

function setup(stored: number) {
  const insertedCss: Array<string> = [];
  const removedKeys: Array<string> = [];
  const steps: Array<string> = [];
  const listeners = new Set<(prefs: TextSizePrefs) => void>();
  const handlers: Record<string, () => void> = {};
  let destroyed = false;
  let key = 0;
  const contents = {
    isDestroyed: () => destroyed,
    insertCSS: async (css: string) => {
      insertedCss.push(css);
      key += 1;
      steps.push(`insert css-${key}`);
      return `css-${key}`;
    },
    removeInsertedCSS: async (insertedKey: string) => {
      removedKeys.push(insertedKey);
      steps.push(`remove ${insertedKey}`);
    },
    on: (event: string, listener: () => void) => {
      handlers[event] = listener;
    },
    once: (event: string, listener: () => void) => {
      handlers[event] = listener;
    },
  };
  followTextSize(contents, {
    getPrefs: async () => ({ window: { textSize: stored } }),
    subscribePrefs: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    insertedCss,
    removedKeys,
    steps,
    listeners,
    load: async () => {
      handlers["did-finish-load"]?.();
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    },
    change: async (textSize: number) => {
      for (const listener of listeners) listener({ window: { textSize } });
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
  const window = setup(16);
  await window.load();
  expect(window.insertedCss).toEqual([
    ":root { --ds-text-scale: 1.2308; --ds-icon-scale: 1.2308; --ds-text-row-scale: 1.2308; }",
  ]);
});

it("scales icons and rows with larger text", async () => {
  const window = setup(18);
  await window.load();
  expect(window.insertedCss).toEqual([
    ":root { --ds-text-scale: 1.3846; --ds-icon-scale: 1.3846; --ds-text-row-scale: 1.3846; }",
  ]);
});

it("scales icons and rows with compact text", async () => {
  const window = setup(11);
  await window.load();
  expect(window.insertedCss).toEqual([
    ":root { --ds-text-scale: 0.8462; --ds-icon-scale: 0.8462; --ds-text-row-scale: 0.8462; }",
  ]);
});

it("replaces the inserted rule as text size changes", async () => {
  const window = setup(13);
  await window.load();
  await window.change(16);
  expect(window.removedKeys).toEqual(["css-1"]);
  expect(window.insertedCss).toEqual([
    ":root { --ds-text-scale: 1; --ds-icon-scale: 1; --ds-text-row-scale: 1; }",
    ":root { --ds-text-scale: 1.2308; --ds-icon-scale: 1.2308; --ds-text-row-scale: 1.2308; }",
  ]);
});

it("adds the new rule before it removes the old one", async () => {
  const window = setup(16);
  await window.load();
  await window.change(18);
  expect(window.steps).toEqual([
    "insert css-1",
    "insert css-2",
    "remove css-1",
  ]);
});

it("leaves the rule alone when another setting is saved", async () => {
  const window = setup(16);
  await window.load();
  await window.change(16);
  expect(window.steps).toEqual(["insert css-1"]);
});

it("applies the text scale again after a reload", async () => {
  const window = setup(16);
  await window.load();
  await window.load();
  expect(window.steps).toEqual(["insert css-1", "insert css-2"]);
});

it("stops listening once the window is destroyed", async () => {
  const window = setup(13);
  window.destroy();
  expect(window.listeners.size).toBe(0);
  await window.change(18);
  expect(window.insertedCss).toEqual([]);
});
