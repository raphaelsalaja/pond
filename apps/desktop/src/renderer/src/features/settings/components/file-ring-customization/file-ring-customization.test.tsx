import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { FileRingSetting } from "./";

afterEach(() => {
  toastManager.close();
  bridge.reset();
});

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

function removeButtons(): Array<HTMLButtonElement> {
  return [...document.body.querySelectorAll("button")].filter((button) =>
    button.getAttribute("aria-label")?.startsWith("Remove "),
  );
}

it("puts the ring back when saving a change fails", async () => {
  const prefs: Prefs = {
    ...DEFAULT_PREFS,
    fileRing: {
      ...DEFAULT_PREFS.fileRing,
      items: [
        { kind: "action", action: "new-folder" },
        { kind: "action", action: "search" },
      ],
    },
  };
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "settings.setPrefs": () => {
        throw new Error("Disk full");
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<FileRingSetting />));
    await settle();
    const customize = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Customize",
    );
    await act(async () => customize?.click());
    await settle();
    expect(removeButtons()).toHaveLength(2);
    await act(async () => removeButtons()[0]?.click());
    await settle();
    expect(removeButtons()).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
