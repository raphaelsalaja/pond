import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import { closeSave, followDeparture } from "@/features/saves/lib/save-nav";
import {
  clearSaveSelection,
  dropDepartedSaves,
  selectFromGroup,
  selectOnlySave,
} from "@/features/saves/lib/select";
import { pool } from "@/features/saves/state/pool";
import { resultNavigation } from "@/features/saves/state/result-navigation";
import { primarySelection, selection } from "@/features/saves/state/selection";
import {
  closeSnoozeDialog,
  useSnoozeDialog,
} from "@/features/saves/state/snooze-dialog";
import { libraryViewContext } from "@/features/saves/state/view-context";
import type { Save, SaveFile } from "@/features/saves/types";
import {
  bindingKeys,
  configureShortcuts,
  resolveShortcuts,
  SHORTCUTS,
  shortcutConflict,
  shortcutGlyphs,
} from "@/shared/lib/shortcuts";
import { bridge } from "@/shared/test/pond-bridge";
import { SaveHotkeys } from "./save-hotkeys";

function image(path: string): SaveFile {
  return {
    kind: "image",
    path,
    mimeType: "image/jpeg",
    sha256: path,
    size: 10,
  };
}

function save(
  id: string,
  files: Array<SaveFile>,
  overrides: Partial<Save> = {},
): Save {
  return {
    id,
    source: "instagram",
    sourceId: id,
    url: `https://example.test/${id}`,
    title: id,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: "image",
    files,
    tags: [],
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
    status: "complete",
    ...overrides,
  };
}

const carousel = save("carousel", [image("one.jpg"), image("two.jpg")]);
const single = save("single", [image("only.jpg")]);

function primary(id: string) {
  return vi.waitFor(() => expect(primarySelection.get()).toBe(id));
}

describe("Split Into Saves hotkey", () => {
  let host: HTMLDivElement;
  let root: Root;
  const calls: Array<{ name: string; ids: ReadonlyArray<string> }> = [];

  function collection(): HTMLElement {
    const element = host.querySelector<HTMLElement>("[data-save-collection]");
    if (!element) throw new Error("Missing collection");
    return element;
  }

  async function press(key: string, target: EventTarget = collection()) {
    await act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    calls.length = 0;
    configureShortcuts({ profile: "pond", overrides: {} });
    bridge.use({
      query: {
        "saves.split": ({ ids }) => {
          calls.push({ name: "saves.split", ids });
          return { ok: true, split: 1, created: 1 };
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    pool.clear();
    clearSaveSelection();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    pool.clear();
    clearSaveSelection();
  });

  async function mount() {
    await act(async () => {
      root.render(
        <HotkeysProvider>
          <div
            tabIndex={0}
            data-save-collection=""
            role="listbox"
            aria-label="Saves"
          >
            <SaveHotkeys />
          </div>
        </HotkeysProvider>,
      );
    });
    collection().focus();
  }

  it("registers S and splits the selection only when the command applies", async () => {
    expect(SHORTCUTS["save.split"]).toEqual({
      keys: "S",
      label: "Split Into Saves",
      group: "Saves",
    });
    expect(shortcutGlyphs("save.split")).toEqual(["S"]);
    for (const profile of ["pond", "eagle"] as const) {
      expect(
        shortcutConflict("save.split", "S", { profile, overrides: {} }),
      ).toBeNull();
    }

    pool.upsert(carousel);
    pool.upsert(single);
    await mount();

    await press("s");
    expect(calls).toEqual([]);

    await act(async () => selectOnlySave(single.id));
    await press("s");
    expect(calls).toEqual([]);

    await act(async () => {
      selection.set([carousel.id, single.id]);
      primarySelection.set(carousel.id);
    });
    await press("s");
    expect(calls).toEqual([
      { name: "saves.split", ids: [carousel.id, single.id] },
    ]);

    calls.length = 0;
    await act(async () => selectOnlySave(carousel.id));
    const field = document.createElement("input");
    collection().append(field);
    field.focus();
    await press("s", field);
    expect(calls).toEqual([]);

    field.remove();
    collection().focus();
    const outside = document.createElement("button");
    host.append(outside);
    outside.focus();
    await press("s", outside);
    expect(calls).toEqual([]);

    collection().focus();
    await act(async () => {
      pool.upsert(save(carousel.id, carousel.files, { deletedAt: 5 }));
    });
    await press("s");
    expect(calls).toEqual([]);

    await act(async () => {
      pool.upsert(save(carousel.id, carousel.files, { status: "ingesting" }));
    });
    await press("s");
    expect(calls).toEqual([]);

    await act(async () => {
      pool.upsert(carousel);
    });
    await press("s");
    expect(calls).toEqual([{ name: "saves.split", ids: [carousel.id] }]);
  });
});

interface TriageInput {
  ids?: ReadonlyArray<string>;
}

describe("Triage hotkeys", () => {
  let host: HTMLDivElement;
  let root: Root;
  const calls: Array<{ name: string; input: TriageInput }> = [];

  function bulkEdits() {
    return calls.filter((call) => call.name === "saves.bulkEdit");
  }

  function collection(): HTMLElement {
    const element = host.querySelector<HTMLElement>("[data-save-collection]");
    if (!element) throw new Error("Missing collection");
    return element;
  }

  async function press(key: string, init: KeyboardEventInit = {}) {
    await act(async () => {
      collection().dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: `Key${key.toUpperCase()}`,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
      await Promise.resolve();
    });
  }

  beforeEach(async () => {
    calls.length = 0;
    configureShortcuts({ profile: "pond", overrides: {} });
    document.documentElement.setAttribute("data-reduce-motion", "true");
    bridge.use({
      query: {
        "saves.bulkEdit": (input) => {
          calls.push({ name: "saves.bulkEdit", input });
          return { changed: input.ids.length, undoId: "step-1" };
        },
        "saves.getMany": (input) => {
          calls.push({ name: "saves.getMany", input });
          return [];
        },
        "feedback.emit": () => ({ ok: true }),
      },
    });
    pool.clear();
    clearSaveSelection();
    for (const id of ["a", "b", "c"]) pool.upsert(save(id, [image(id)]));
    resultNavigation.setSource({ key: "triage", ids: ["a", "b", "c"] });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <HotkeysProvider>
          <div
            tabIndex={0}
            data-save-collection=""
            role="listbox"
            aria-label="Saves"
          >
            <SaveHotkeys />
          </div>
        </HotkeysProvider>,
      );
    });
    collection().focus();
    await act(async () => selectOnlySave("a"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    resultNavigation.setSource({ ids: [] });
    document.documentElement.removeAttribute("data-reduce-motion");
    libraryViewContext.set([], "library");
    pool.clear();
    clearSaveSelection();
  });

  it("binds triage actions without colliding in either profile", () => {
    const ids = [
      "save.add-to-recent-folder",
      "save.assign-multiple-folders",
      "save.favorite",
      "save.skip",
      "save.skip-back",
    ] as const;
    for (const profile of ["pond", "eagle"] as const) {
      const preferences = { profile, overrides: {} };
      const bindings = resolveShortcuts(preferences);
      for (const id of ids) {
        expect(
          shortcutConflict(id, bindingKeys(bindings, id), preferences),
        ).toBeNull();
      }
    }
  });

  it("skips forward and back without editing the Save", async () => {
    await press("j");
    await primary("b");
    await press("j");
    await primary("c");
    await press("j");
    await primary("c");
    await press("k");
    await primary("b");
    expect(calls.filter((call) => call.name === "saves.bulkEdit")).toEqual([]);
    expect(pool.get("a")).toEqual(save("a", [image("a")]));
  });

  it("toggles Favorite for the selection with one change", async () => {
    await act(async () => {
      selection.set(["a", "b"]);
      primarySelection.set("a");
    });
    await press("F", { shiftKey: true });
    expect(calls).toEqual([
      {
        name: "saves.bulkEdit",
        input: {
          ids: ["a", "b"],
          operation: { kind: "favorite", favorite: true },
        },
      },
    ]);
    expect(pool.get("b")?.favorite).toBe(true);

    calls.length = 0;
    await press("F", { shiftKey: true });
    expect(calls).toEqual([
      {
        name: "saves.bulkEdit",
        input: {
          ids: ["a", "b"],
          operation: { kind: "favorite", favorite: false },
        },
      },
    ]);
  });

  it("moves the open Save to Trash without asking", async () => {
    await press("Backspace", { code: "Backspace" });
    await vi.waitFor(() => expect(bulkEdits()).toHaveLength(1));
    expect(bulkEdits()).toEqual([
      {
        name: "saves.bulkEdit",
        input: { ids: ["a"], operation: { kind: "trash" } },
      },
    ]);
  });

  it("never restores a trashed Save that the grid still shows", async () => {
    bridge.use({ tx: async () => {} });
    await press("Backspace", { code: "Backspace" });
    await press("Backspace", { code: "Backspace" });
    await act(async () => selection.set(["a"]));
    await press("Backspace", { code: "Backspace" });
    expect(bulkEdits()).toHaveLength(1);
    expect(window.pond.tx).not.toHaveBeenCalled();
    expect(pool.get("a")?.deletedAt).not.toBeNull();
  });

  it("moves the viewer on once the results drop the Save it trashed", async () => {
    const router = await openLibraryAt("/?save=a");
    const stop = followDeparture("a");
    try {
      await press("Backspace", { code: "Backspace" });
      await vi.waitFor(() => expect(selection.size()).toBe(0));
      expect(currentLocation(router).search.save).toBe("a");
      await act(async () =>
        resultNavigation.setSource({ key: "triage", ids: ["b", "c"] }),
      );
      await vi.waitFor(() =>
        expect(currentLocation(router).search.save).toBe("b"),
      );
    } finally {
      stop();
      closeSave();
    }
  });

  it("ignores a held key", async () => {
    await press("Backspace", { code: "Backspace", repeat: true });
    expect(bulkEdits()).toEqual([]);
  });

  it("ignores a second press on a Save shown from a group until the results reload", async () => {
    await act(async () => selectFromGroup("a", ["a", "b", "c"]));
    await press("Backspace", { code: "Backspace" });
    await press("Backspace", { code: "Backspace" });
    expect(bulkEdits()).toHaveLength(1);
    expect(selection.snapshot()).toEqual(["a"]);
    await act(async () => dropDepartedSaves(new Set(["a"])));
    expect(selection.snapshot()).toEqual(["b"]);
    await press("Backspace", { code: "Backspace" });
    expect(bulkEdits().map((call) => call.input)).toEqual([
      { ids: ["a"], operation: { kind: "trash" } },
      { ids: ["b"], operation: { kind: "trash" } },
    ]);
  });

  it("ignores a second press when the selection reaches past the loaded results", async () => {
    const edit = Promise.withResolvers<{ changed: number; undoId: null }>();
    bridge.use({
      query: {
        "saves.bulkEdit": (input) => {
          calls.push({ name: "saves.bulkEdit", input });
          return edit.promise;
        },
      },
    });
    resultNavigation.setSource({ key: "triage", ids: ["a", "b"] });
    await act(async () => selection.set(["a", "b", "c", "not-loaded"]));
    await press("Backspace", { code: "Backspace" });
    await press("Backspace", { code: "Backspace" });
    expect(bulkEdits()).toHaveLength(1);
    expect(pool.get("c")?.deletedAt).not.toBeNull();
    await act(async () => edit.resolve({ changed: 4, undoId: null }));
    await press("Backspace", { code: "Backspace" });
    expect(bulkEdits()).toHaveLength(1);
  });

  it("restores a selected Save that is already in Trash", async () => {
    libraryViewContext.set(["a", "b", "c"], "trash");
    pool.upsert(save("a", [image("a")], { deletedAt: 5 }));
    await press("Backspace", { code: "Backspace" });
    await vi.waitFor(() => expect(bulkEdits()).toHaveLength(1));
    expect(bulkEdits()).toEqual([
      {
        name: "saves.bulkEdit",
        input: { ids: ["a"], operation: { kind: "untrash" } },
      },
    ]);
  });
});

interface EditInput {
  ids?: ReadonlyArray<string>;
  operation?: { kind: string; state?: string | null };
}

function SnoozeProbe() {
  const dialog = useSnoozeDialog();
  return <output data-snooze={dialog?.saveIds.join(",") ?? ""} />;
}

describe("Inbox hotkeys", () => {
  let host: HTMLDivElement;
  let root: Root;
  const edits: Array<EditInput> = [];

  function snoozing(): string | null {
    return (
      host.querySelector("[data-snooze]")?.getAttribute("data-snooze") ?? null
    );
  }

  async function press(key: string) {
    const target = host.querySelector<HTMLElement>("[data-save-collection]");
    if (!target) throw new Error("Missing collection");
    target.focus();
    await act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: `Key${key.toUpperCase()}`,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    });
  }

  beforeEach(async () => {
    edits.length = 0;
    configureShortcuts({ profile: "pond", overrides: {} });
    bridge.use({
      query: {
        "saves.bulkEdit": (input) => {
          edits.push(input);
          return { changed: input.ids.length, undoId: null };
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    pool.clear();
    clearSaveSelection();
    pool.upsert(save("waiting", [image("a.jpg")], { inboxState: "review" }));
    pool.upsert(save("library", [image("b.jpg")]));
    await act(async () => {
      root.render(
        <HotkeysProvider>
          <div
            tabIndex={0}
            data-save-collection=""
            role="listbox"
            aria-label="Saves"
          >
            <SaveHotkeys />
          </div>
          <SnoozeProbe />
        </HotkeysProvider>,
      );
    });
  });

  afterEach(async () => {
    closeSnoozeDialog();
    await act(async () => root.unmount());
    host.remove();
    pool.clear();
    clearSaveSelection();
  });

  it("binds P and H without colliding in either profile", () => {
    expect(shortcutGlyphs("save.mark-processed")).toEqual(["P"]);
    expect(shortcutGlyphs("save.snooze")).toEqual(["H"]);
    for (const profile of ["pond", "eagle"] as const) {
      const preferences = { profile, overrides: {} };
      expect(
        shortcutConflict("save.mark-processed", "P", preferences),
      ).toBeNull();
      expect(shortcutConflict("save.snooze", "H", preferences)).toBeNull();
    }
  });

  it("marks only Saves waiting in the Inbox processed", async () => {
    await act(async () => selectOnlySave("library"));
    await press("p");
    expect(edits).toEqual([]);

    await act(async () => {
      selection.set(["waiting", "library"]);
      primarySelection.set("waiting");
    });
    await press("p");
    expect(edits).toEqual([
      { ids: ["waiting"], operation: { kind: "inbox", state: "processed" } },
    ]);
  });

  it("follows the primary Save when the viewer has moved past the selection", async () => {
    await act(async () => {
      selection.set(["library"]);
      primarySelection.set("waiting");
    });
    await press("p");
    expect(edits).toEqual([
      { ids: ["waiting"], operation: { kind: "inbox", state: "processed" } },
    ]);
  });

  it("opens the snooze picker for a waiting Save", async () => {
    await act(async () => selectOnlySave("library"));
    await press("h");
    expect(snoozing()).toBe("");

    await act(async () => selectOnlySave("waiting"));
    await press("h");
    expect(snoozing()).toBe("waiting");
  });
});
