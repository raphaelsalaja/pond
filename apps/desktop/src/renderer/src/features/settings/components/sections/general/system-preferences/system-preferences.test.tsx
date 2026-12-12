import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";

let root: Root;
let host: HTMLDivElement;
let saved: Array<string>;
let applied: number;

function withProxyUrl(proxyUrl: string): Prefs {
  return {
    ...DEFAULT_PREFS,
    system: { ...DEFAULT_PREFS.system, proxyMode: "manual", proxyUrl },
  };
}

beforeEach(async () => {
  /** The prefs store subscribes once per module, so each test loads a fresh one. */
  vi.resetModules();
  saved = [];
  applied = 0;
  bridge.use({
    query: {
      "settings.getPrefs": () => withProxyUrl("http://proxy:8080"),
      "settings.setPrefs": (patch) => {
        const proxyUrl = patch?.system?.proxyUrl ?? "";
        saved.push(proxyUrl);
        return { ok: true as const, prefs: withProxyUrl(proxyUrl) };
      },
      "system.applyPrefs": () => {
        applied += 1;
        return { ok: true as const, restartRequired: true };
      },
    },
  });
  const { SystemPreferences } = await import("./");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SystemPreferences />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function field(): HTMLInputElement {
  const input = host.querySelector("input");
  if (!input) throw new Error("Missing Proxy URL field");
  return input;
}

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function commit() {
  await act(async () => {
    field().focus();
    field().blur();
  });
}

it("rejects an address Chromium can't use and keeps the saved one", async () => {
  await type("proxy:8080");
  await commit();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "Enter an address like http://127.0.0.1:8080.",
  );
  expect(field().getAttribute("aria-invalid")).toBe("true");
  expect(saved).toEqual([]);
  await type("socks5://127.0.0.1:1080");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await commit();
  await vi.waitFor(() => expect(applied).toBe(1));
  expect(saved).toEqual(["socks5://127.0.0.1:1080"]);
});

it("saves only when the address changes", async () => {
  expect(field().value).toBe("http://proxy:8080");
  await commit();
  await type(" http://proxy:8080 ");
  await commit();
  expect(saved).toEqual([]);
  expect(applied).toBe(0);
  await type("");
  await commit();
  await vi.waitFor(() => expect(applied).toBe(1));
  expect(saved).toEqual([""]);
});

it("follows a change saved elsewhere unless you're editing", async () => {
  await act(async () =>
    bridge.emit("onPrefsChanged", withProxyUrl("http://other:3128")),
  );
  expect(field().value).toBe("http://other:3128");
  await type("http://mine:9000");
  await act(async () =>
    bridge.emit("onPrefsChanged", withProxyUrl("http://third:3128")),
  );
  expect(field().value).toBe("http://mine:9000");
});
