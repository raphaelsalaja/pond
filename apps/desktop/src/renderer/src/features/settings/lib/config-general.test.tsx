import { afterEach, expect, it } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { generalSection } from "./config-general";

afterEach(() => {
  toastManager.close();
  bridge.reset();
});

function applyFor(key: string): () => void {
  for (const group of generalSection.groups ?? []) {
    for (const item of group.items ?? []) {
      if (item.key === key && "apply" in item && item.apply) return item.apply;
    }
  }
  throw new Error(`Missing apply for ${key}`);
}

function nextToastTitle(): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const stop = toastManager[" subscribe"]((event) => {
    if (event.action !== "add") return;
    stop();
    resolve(String(event.options.title));
  });
  return promise;
}

it("tells you when Pond couldn't apply a window setting", async () => {
  bridge.use({
    query: {
      "window.applyPrefs": () => ({
        ok: false as const,
        error: "Login items are unavailable.",
      }),
    },
  });
  const toast = nextToastTitle();
  applyFor("launchHidden")();
  expect(await toast).toBe("Couldn't apply this setting");
});
