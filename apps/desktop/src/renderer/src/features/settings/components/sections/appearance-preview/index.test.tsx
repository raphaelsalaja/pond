import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { IS_MAC } from "@/shared/lib/platform";
import { bridge } from "@/shared/test/pond-bridge";
import { AppearancePreview } from "./";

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

function withValues(
  preferences: Partial<Prefs["preferences"]>,
  window: Partial<Prefs["window"]>,
): Prefs {
  return {
    ...DEFAULT_PREFS,
    preferences: { ...DEFAULT_PREFS.preferences, ...preferences },
    window: { ...DEFAULT_PREFS.window, ...window },
  };
}

it("follows Tint, Roundness and Optical Size as they change, and stays out of the way", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () =>
        withValues(
          { fontRoundness: 25, fontOpticalSizeAuto: true, fontOpticalSize: 14 },
          { translucent: true, translucentTint: 60 },
        ),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AppearancePreview />));
    await settle();
    const preview = host.querySelector<HTMLElement>("[aria-hidden]");
    if (!preview) throw new Error("Missing the preview");
    expect(preview.style.getPropertyValue("--preview-roundness")).toBe("25");
    expect(preview.style.getPropertyValue("--preview-tint")).toBe("60%");
    expect(preview.dataset.opticalSize).toBeUndefined();
    expect(preview.hasAttribute("data-translucent")).toBe(IS_MAC);
    expect(preview.querySelector("button, a, input, [tabindex]")).toBeNull();

    /** A slider drag writes prefs, and every reader gets the new values from main. */
    await act(async () =>
      bridge.emit(
        "onPrefsChanged",
        withValues(
          {
            fontRoundness: 80,
            fontOpticalSizeAuto: false,
            fontOpticalSize: 32,
          },
          { translucent: true, translucentTint: 15 },
        ),
      ),
    );
    expect(preview.style.getPropertyValue("--preview-roundness")).toBe("80");
    expect(preview.style.getPropertyValue("--preview-optical-size")).toBe("32");
    expect(preview.dataset.opticalSize).toBe("fixed");
    expect(preview.style.getPropertyValue("--preview-tint")).toBe("15%");

    await act(async () =>
      bridge.emit("onPrefsChanged", withValues({}, { translucent: false })),
    );
    expect(preview.hasAttribute("data-translucent")).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
