import { PrefsSchema } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { normalise } from "@/features/saves";
import { dropDepartedSaves } from "@/features/saves/lib/select";
import { moveSelectionToTrash } from "@/features/saves/lib/triage";
import { resultNavigation, selection } from "@/features/saves/navigation";
import { pool } from "@/features/saves/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { HoverPreview } from "../";

const IDS = ["one", "two", "three", "four"];

let root: Root | null = null;

function fixture(id: string) {
  return wireSave({
    id,
    source: "web",
    sourceId: id,
    url: `https://fixture.test/${id}`,
    title: `Save ${id}`,
    files: [],
  });
}

function seed(ids: ReadonlyArray<string>) {
  for (const id of ids) {
    const save = normalise(fixture(id));
    if (!save) throw new Error("Invalid fixture");
    pool.upsert(save);
  }
}

function select(ids: ReadonlyArray<string>, cursor = ids.at(-1) ?? null) {
  selection.set(ids);
  selection.setCursor(cursor);
}

async function render(spaceAction = "quick-look") {
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({ viewer: { spaceAction } }),
      "saves.getMany": ({ ids }: { ids: Array<string> }) => ids.map(fixture),
      "saves.quickLook": () => ({ ok: true }),
      "saves.bulkEdit": () => ({ changed: 1, undoId: null }),
    },
  });
  const host = document.createElement("div");
  host.setAttribute("data-save-collection", "");
  host.tabIndex = 0;
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<HoverPreview />));
  host.focus();
}

async function press(key: string, code = key) {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

const space = () => press(" ", "Space");
const gridFocused = () =>
  expect
    .poll(() => document.activeElement?.getAttribute("role"))
    .toBe("listbox");
async function openGrid() {
  await space();
  await gridFocused();
}
const preview = () => document.querySelector("[data-quick-preview][data-open]");
const label = () => preview()?.getAttribute("aria-label");
const tiles = () => [
  ...document.querySelectorAll("[data-quick-preview] [role='option']"),
];
const tileNames = () => tiles().map((tile) => tile.getAttribute("aria-label"));
const highlighted = () =>
  document
    .querySelector("[data-quick-preview] [aria-selected='true']")
    ?.getAttribute("aria-label");

async function clickButton(text: string) {
  const button = [
    ...document.querySelectorAll<HTMLElement>("[data-quick-preview] button"),
  ].find((node) => (node.ariaLabel ?? node.textContent) === text);
  if (!button) throw new Error(`No "${text}" button`);
  await act(async () => button.click());
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  resultNavigation.setSource({ ids: [] });
  selection.clear();
  pool.clear();
  document.body.replaceChildren();
});

it("opens several Saves as a grid in Library order, even when Space is set to Quick Look", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["four", "one", "three"]);
  await render();
  await space();
  expect(label()).toBe("3 Saves");
  expect(tileNames()).toEqual(["Save one", "Save three", "Save four"]);
  expect(highlighted()).toBe("Save three");
  expect(selection.snapshot()).toEqual(["four", "one", "three"]);
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "saves.quickLook",
    expect.anything(),
  );
  await space();
  expect(preview()).toBeNull();
});

it("still opens one Save in Quick Look", async () => {
  const save = normalise({
    ...fixture("one"),
    mediaType: "image",
    files: [
      {
        path: "one.png",
        kind: "image",
        mimeType: "image/png",
        sha256: "one",
        size: 1,
      },
    ],
  });
  if (!save) throw new Error("Invalid fixture");
  pool.upsert(save);
  select(["one"]);
  await render();
  await space();
  expect(preview()).toBeNull();
  expect(window.pond.query).toHaveBeenCalledWith("saves.quickLook", {
    id: "one",
    fileIndex: 0,
  });
});

it("opens one Save on its own, steps within the selection, and returns to the grid", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two", "four"], "one");
  await render();
  await openGrid();
  await press("ArrowRight");
  expect(highlighted()).toBe("Save two");
  expect(selection.snapshot()).toHaveLength(3);
  await press("Enter");
  expect(label()).toBe("Save two");
  expect(selection.snapshot()).toEqual(["two"]);
  await press("ArrowRight");
  expect(label()).toBe("Save four");
  await press("ArrowRight");
  expect(label()).toBe("Save four");
  await clickButton("Show Grid");
  expect(label()).toBe("3 Saves");
  expect(highlighted()).toBe("Save four");
});

it("selects everything again after closing a Save opened from the grid", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two", "four"], "one");
  await render();
  await openGrid();
  await act(async () =>
    tiles()[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  expect(label()).toBe("Save two");
  await space();
  expect(preview()).toBeNull();
  await expect.poll(() => selection.snapshot()).toEqual(["one", "two", "four"]);
});

it("trashes only the Save on screen and shows the next one", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two", "four"], "two");
  await render();
  await openGrid();
  await press("Enter");
  const targets = selection.snapshot();
  expect(targets).toEqual(["two"]);
  await act(() => moveSelectionToTrash(targets));
  expect(label()).toBe("Save two");
  await act(async () => dropDepartedSaves(new Set(targets)));
  expect(label()).toBe("Save four");
  await clickButton("Show Grid");
  expect(tileNames()).toEqual(["Save one", "Save four"]);
});

it("shows the next one at once when the trashed Save is past the loaded results", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: ["one"] });
  select(["one", "two", "four"], "two");
  await render();
  await openGrid();
  await press("Enter");
  await act(() => moveSelectionToTrash(["two"]));
  expect(label()).not.toBe("Save two");
  expect(selection.snapshot()).toHaveLength(1);
});

it("keeps showing the Save, and the rest of the selection, when its move to Trash fails", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two", "four"], "two");
  await render();
  bridge.use({
    query: {
      "saves.bulkEdit": () => Promise.reject(new Error("Disk unavailable")),
    },
  });
  await openGrid();
  await press("Enter");
  await act(() => moveSelectionToTrash(["two"]));
  expect(label()).toBe("Save two");
  expect(selection.snapshot()).toEqual(["two"]);
  await clickButton("Show Grid");
  expect(tileNames()).toEqual(["Save one", "Save two", "Save four"]);
  await act(() => moveSelectionToTrash(selection.snapshot()));
  expect(label()).toBe("3 Saves");
  expect(selection.snapshot()).toEqual(["one", "two", "four"]);
});

it("keeps one trashed Save on screen until the results drop it, then closes for good", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one"]);
  await render("preview");
  await space();
  await act(() => moveSelectionToTrash(["one"]));
  expect(label()).toBe("Save one");
  expect(selection.snapshot()).toEqual([]);
  await act(async () => dropDepartedSaves(new Set(["one"])));
  expect(preview()).toBeNull();
  await act(async () => select(["four"]));
  expect(preview()).toBeNull();
});

it("closes for good when the whole grid is trashed", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two"]);
  await render();
  await openGrid();
  const popup = document.querySelector("[data-quick-preview]");
  await act(() => moveSelectionToTrash(selection.snapshot()));
  expect(preview()).toBeNull();
  expect(popup?.getAttribute("aria-label")).not.toBe("Save two");
  await act(async () => select(["four"]));
  expect(preview()).toBeNull();
});

it("keeps Compare for two Saves and returns to the grid from it", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(["one", "two"]);
  await render();
  await openGrid();
  await clickButton("Compare");
  expect(label()).toBe("Compare Saves");
  await clickButton("Close Comparison");
  expect(label()).toBe("2 Saves");
});

it("hands focus back to the Library after a Save opened from the grid closes", async () => {
  seed(IDS);
  resultNavigation.setSource({ ids: IDS });
  select(IDS, "one");
  await render();
  const library = document.activeElement;
  await openGrid();
  await press("Enter");
  await clickButton("Show Grid");
  await gridFocused();
  await press("Enter");
  await space();
  expect(preview()).toBeNull();
  await expect.poll(() => document.activeElement).toBe(library);
});
