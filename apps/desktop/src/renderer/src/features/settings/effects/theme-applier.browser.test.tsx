import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { ThemeApplier } from "./theme-applier";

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

function withTextZoom(textZoom: number): Prefs {
  return {
    ...DEFAULT_PREFS,
    window: { ...DEFAULT_PREFS.window, textZoom },
  };
}

it("scales typography tokens from the text zoom preference", async () => {
  bridge.use({
    query: { "settings.getPrefs": () => withTextZoom(125) },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const element = document.documentElement;
  try {
    await act(async () => root.render(<ThemeApplier />));
    await settle();
    expect(element.style.getPropertyValue("--ds-text-scale")).toBe("1.25");

    await act(async () => bridge.emit("onPrefsChanged", withTextZoom(90)));
    await settle();
    expect(element.style.getPropertyValue("--ds-text-scale")).toBe("0.9");
  } finally {
    await act(async () => root.unmount());
    element.style.removeProperty("--ds-text-scale");
    host.remove();
  }
});
