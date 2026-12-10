import type { LibraryMarkSource } from "@shared/library-mark";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { LibraryCustomizeDialog } from ".";

const LOGO = "data:image/png;base64,bG9nbw==";
const POND_LOGO = "data:image/png;base64,cG9uZA==";
const SOURCE = "data:image/png;base64,c291cmNl";

let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();

beforeEach(() => {
  bridge.use({
    query: {
      "library.identity.pickIcon": () => ({
        ok: true,
        image: { src: SOURCE, width: 400, height: 200 },
      }),
      "library.identity.cropIcon": () => ({ ok: true, icon: LOGO }),
      "library.identity.pondLogo": () => ({ ok: true, icon: POND_LOGO }),
      "library.identity.update": () => ({ ok: true, accent: null }),
      "library.rename": ({ name }) => ({
        ok: true,
        path: `/Users/rafa/${name}.pond`,
      }),
    },
  });
  onClose.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function render(mark: LibraryMarkSource | null = null): Promise<void> {
  const client = new QueryClient();
  return act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LibraryCustomizeDialog
          library={{
            path: "/Users/rafa/Memes.pond",
            name: "Memes",
            icon: mark ? LOGO : null,
            mark,
          }}
          onClose={onClose}
        />
      </QueryClientProvider>,
    );
  });
}

function menuItem(label: string): HTMLElement {
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((entry) => entry.textContent?.includes(label));
  if (!item) {
    throw new Error(`Missing ${label}`);
  }
  return item;
}

async function openLogoMenu(): Promise<void> {
  const trigger = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Edit Logo"]',
  );
  if (!trigger) {
    throw new Error("Missing Edit Logo trigger");
  }
  await act(async () => trigger.click());
}

function save(): Promise<void> {
  return act(async () =>
    [...document.querySelectorAll("button")]
      .find((candidate) => candidate.textContent?.trim() === "Save")
      ?.click(),
  );
}

function radio(group: string, label: string): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(
    `[role="radiogroup"][aria-label="${group}"] [role="radio"][aria-label="${label}"]`,
  );
}

function hexField(label: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    `input[aria-label="${label} hex"]`,
  );
  if (!input) {
    throw new Error(`Missing ${label}`);
  }
  return input;
}

function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  return act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
}

function glyphColor(): string {
  const tile = document.querySelector<HTMLElement>("[data-tinted]");
  if (!tile) {
    throw new Error("Missing logo tile");
  }
  return getComputedStyle(tile).color;
}

it("offers emoji, icon, and image logos", async () => {
  await render();
  await openLogoMenu();
  for (const label of [
    "Choose Pond Logo",
    "Choose Emoji",
    "Choose Icon",
    "Upload Image",
  ]) {
    expect(menuItem(label)).toBeDefined();
  }
  expect(document.body.textContent).not.toContain("Reset Logo");
});

function pondTint(label: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(
    `[aria-label="Choose Pond Logo"] button[aria-label="${label}"]`,
  );
  if (!button) {
    throw new Error(`Missing ${label}`);
  }
  return button;
}

it("saves a Pond logo tint as the library logo", async () => {
  await render();
  await openLogoMenu();
  await act(async () => menuItem("Choose Pond Logo").click());
  await vi.waitFor(() =>
    expect(pondTint("Aqua").getAttribute("aria-pressed")).toBe("true"),
  );
  await act(async () => pondTint("Grape").click());
  expect(document.querySelector('[data-mark="pond:grape"]')).not.toBeNull();
  expect(document.querySelector('[role="radiogroup"]')).toBeNull();
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.pondLogo", {
    tint: "grape",
  });
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: POND_LOGO,
    mark: { kind: "pond", tint: "grape" },
  });
});

it("restores the original logo from the Pond logo picker", async () => {
  await render({ kind: "pond", tint: "grape" });
  expect(document.querySelector('[data-mark="pond:grape"]')).not.toBeNull();
  await openLogoMenu();
  await act(async () => menuItem("Choose Pond Logo").click());
  await vi.waitFor(() =>
    expect(pondTint("Grape").getAttribute("aria-pressed")).toBe("true"),
  );
  await act(async () => pondTint("Aqua").click());
  await save();
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "library.identity.pondLogo",
    expect.anything(),
  );
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: null,
    mark: null,
  });
});

it("starts icon logos on the Pond mark", async () => {
  await render();
  await openLogoMenu();
  await act(async () => menuItem("Choose Icon").click());
  await vi.waitFor(() =>
    expect(
      document
        .querySelector('button[aria-label="Pond"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true"),
  );
  expect(document.querySelector('button[aria-label="Folder"]')).toBeNull();
});

it("shows colors only for emoji and icon logos", async () => {
  await render();
  expect(document.querySelector('[role="radiogroup"]')).toBeNull();
  await openLogoMenu();
  await act(async () => menuItem("Choose Icon").click());
  await vi.waitFor(() =>
    expect(radio("Color", "Blue")?.getAttribute("aria-checked")).toBe("true"),
  );
  const presets = document.querySelectorAll(
    '[role="radiogroup"][aria-label="Color"] [role="radio"]',
  );
  expect(presets.length).toBeGreaterThanOrEqual(5);
  expect(presets.length).toBeLessThanOrEqual(8);
  expect(hexField("Custom Color").value).toBe("");
});

it("reopens a saved preset color", async () => {
  await render({ kind: "icon", icon: "rocket", color: "gold" });
  expect(radio("Color", "Gold")?.getAttribute("aria-checked")).toBe("true");
  expect(document.querySelector('[data-mark="icon:rocket"]')).not.toBeNull();
});

it("reopens a retired swatch as its custom color, unchanged on save", async () => {
  await render({ kind: "icon", icon: "rocket", color: "teal-bright" });
  expect(
    document.querySelector(
      '[role="radiogroup"][aria-label="Color"] [aria-checked="true"]',
    ),
  ).toBeNull();
  expect(hexField("Custom Color").value).toMatch(/^#[0-9a-f]{6}$/i);
  await act(async () => radio("Icon Color", "White")?.click());
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: expect.stringMatching(/^data:image\/png;base64,/),
    mark: {
      kind: "icon",
      icon: "rocket",
      color: "teal-bright",
      glyph: "white",
    },
  });
});

it("reopens a mark with a retired shade on its hue", async () => {
  await render({ kind: "emoji", emoji: "🐳", color: "navy-deep" });
  expect(
    document
      .querySelector('[role="radio"][aria-label="Blue"]')
      ?.getAttribute("aria-checked"),
  ).toBe("true");
});

it("offers an icon color only for icon logos, starting on Auto", async () => {
  await render({ kind: "emoji", emoji: "🐳", color: "gold" });
  expect(radio("Color", "Gold")).not.toBeNull();
  expect(
    document.querySelector('[role="radiogroup"][aria-label="Icon Color"]'),
  ).toBeNull();
  await openLogoMenu();
  await act(async () => menuItem("Choose Icon").click());
  await vi.waitFor(() =>
    expect(radio("Icon Color", "Auto")?.getAttribute("aria-checked")).toBe(
      "true",
    ),
  );
  expect(radio("Icon Color", "White")).not.toBeNull();
  expect(radio("Icon Color", "Black")).not.toBeNull();
  expect(hexField("Custom Icon Color").value).toBe("");
});

it("draws and saves an icon logo in the chosen icon color", async () => {
  await render({ kind: "icon", icon: "rocket", color: "gold-bright" });
  expect(glyphColor()).not.toBe("rgb(255, 255, 255)");
  await act(async () => radio("Icon Color", "White")?.click());
  expect(radio("Icon Color", "White")?.getAttribute("aria-checked")).toBe(
    "true",
  );
  await vi.waitFor(() => expect(glyphColor()).toBe("rgb(255, 255, 255)"));
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: expect.stringMatching(/^data:image\/png;base64,/),
    mark: {
      kind: "icon",
      icon: "rocket",
      color: "gold-bright",
      glyph: "white",
    },
  });
});

it("saves a custom tile and icon color typed as hex", async () => {
  await render({ kind: "icon", icon: "rocket", color: "gold" });
  await typeInto(hexField("Custom Color"), "#1d3a8a");
  expect(
    document.querySelector(
      '[role="radiogroup"][aria-label="Color"] [aria-checked="true"]',
    ),
  ).toBeNull();
  await vi.waitFor(() => expect(glyphColor()).toBe("rgb(255, 255, 255)"));
  await typeInto(hexField("Custom Icon Color"), "#ffcc00");
  expect(
    document.querySelector(
      '[role="radiogroup"][aria-label="Icon Color"] [aria-checked="true"]',
    ),
  ).toBeNull();
  await vi.waitFor(() => expect(glyphColor()).toBe("rgb(255, 204, 0)"));
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: expect.stringMatching(/^data:image\/png;base64,/),
    mark: { kind: "icon", icon: "rocket", color: "#1d3a8a", glyph: "#ffcc00" },
  });
});

it("picks dark ink for Auto on a light custom tile", async () => {
  await render({ kind: "icon", icon: "rocket", color: "#fde68a" });
  expect(hexField("Custom Color").value.toLowerCase()).toBe("#fde68a");
  expect(glyphColor()).not.toBe("rgb(255, 255, 255)");
});

it("reopens a saved icon logo with its icon color", async () => {
  await render({
    kind: "icon",
    icon: "rocket",
    color: "gold",
    glyph: "#8b5cf6",
  });
  expect(hexField("Custom Icon Color").value.toLowerCase()).toBe("#8b5cf6");
  expect(radio("Icon Color", "Auto")?.getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(glyphColor()).toBe("rgb(139, 92, 246)");
});

it("saves Auto without an icon color, as before", async () => {
  await render({
    kind: "icon",
    icon: "rocket",
    color: "gold-bright",
    glyph: "white",
  });
  await act(async () => radio("Icon Color", "Auto")?.click());
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: expect.stringMatching(/^data:image\/png;base64,/),
    mark: { kind: "icon", icon: "rocket", color: "gold-bright" },
  });
});

function cropDialog(): HTMLElement {
  const dialog = [
    ...document.querySelectorAll<HTMLElement>('[role="dialog"]'),
  ].find((entry) => entry.textContent?.includes("Crop Logo"));
  if (!dialog) {
    throw new Error("Missing Crop Logo");
  }
  return dialog;
}

function cropButton(label: string): HTMLButtonElement {
  const button = [...cropDialog().querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing ${label}`);
  }
  return button;
}

async function uploadImage(): Promise<void> {
  await openLogoMenu();
  await act(async () => menuItem("Upload Image").click());
  await vi.waitFor(() => expect(cropDialog()).toBeDefined());
}

it("crops an uploaded image before saving it as the library logo", async () => {
  await render();
  await uploadImage();
  await act(async () => cropButton("Crop").click());
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.cropIcon", {
    src: SOURCE,
    crop: { x: 100, y: 0, size: 200 },
  });
  await vi.waitFor(() =>
    expect(document.querySelector(`img[src="${LOGO}"]`)).not.toBeNull(),
  );
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.update", {
    icon: LOGO,
    mark: null,
  });
  expect(onClose).toHaveBeenCalled();
});

it("moves the crop with the arrow keys", async () => {
  await render();
  await uploadImage();
  const viewport = cropDialog().querySelector<HTMLElement>(
    '[role="application"]',
  );
  if (!viewport) {
    throw new Error("Missing crop area");
  }
  await act(async () =>
    viewport.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    ),
  );
  await act(async () => cropButton("Crop").click());
  expect(window.pond.query).toHaveBeenCalledWith("library.identity.cropIcon", {
    src: SOURCE,
    crop: { x: expect.closeTo(100 - (8 * 200) / 224, 5), y: 0, size: 200 },
  });
});

it("keeps the current logo when the crop is cancelled", async () => {
  await render();
  await uploadImage();
  await act(async () => cropButton("Cancel").click());
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll('[role="dialog"]')].some((entry) =>
        entry.textContent?.includes("Crop Logo"),
      ),
    ).toBe(false),
  );
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "library.identity.cropIcon",
    expect.anything(),
  );
  expect(document.querySelector(`img[src="${LOGO}"]`)).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("renames the library bundle when the name changes", async () => {
  await render();
  const input = document.querySelector<HTMLInputElement>(
    'input[maxlength="255"]',
  );
  if (!input) {
    throw new Error("Missing name field");
  }
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, "Work");
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await save();
  expect(window.pond.query).toHaveBeenCalledWith("library.rename", {
    name: "Work",
  });
});
