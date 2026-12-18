import { PrefsSchema } from "@pond/schema";
import type { LibraryQueryRequest } from "@shared/library-query";
import { createRoute, RouterProvider } from "@tanstack/react-router";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/app/effects/save-library-bridge";
import { createLibraryTestRouter } from "@/app/test/library-router";
import { useCommandContext } from "@/features/library/state/command-context";
import { commandMenu } from "@/features/library/state/command-menu";
import { folders } from "@/features/library/state/folders";
import { clearRecents, normalise, useTrackVisit } from "@/features/saves";
import { resultNavigation, selection } from "@/features/saves/navigation";
import { pool } from "@/features/saves/pool";
import type { SaveHit, SaveLookup } from "@/features/search";
import { bridge } from "@/shared/test/pond-bridge";
import { CommandMenuHost } from "./";

const openSave = vi.fn();
let viewIds: Array<string> = [];
const viewRequests: Array<LibraryQueryRequest> = [];

const posterTag = {
  id: "tag-poster",
  name: "poster",
  description: null,
  starred: false,
  archived: false,
  lastUsedAt: null,
  usageCount: 0,
  createdAt: new Date(0),
};

function wait(ms: number) {
  return act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
  );
}

function nextFrame() {
  return act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

function Registered() {
  useCommandContext("Current Source", () => [
    { label: "Sync Now", onClick: () => {} },
  ]);
  return null;
}

function RecentVisit({ saveId }: { saveId: string }) {
  useTrackVisit(saveId);
  return null;
}

function addSave(
  id: string,
  title: string,
  tags: Array<string> = [],
  deletedAt: number | null = null,
) {
  const save = normalise({
    id,
    source: "local",
    title,
    url: `pond://${id}`,
    author: "Pond",
    mediaType: "text",
    tags,
    deletedAt,
  });
  if (!save) {
    throw new Error("Invalid save fixture");
  }
  pool.upsert(save);
  return save;
}

const lookups = {
  hits: new Map<string, ReadonlyArray<SaveHit>>(),
  pending: new Set<string>(),
  version: 0,
  listeners: new Set<() => void>(),
};

function publish(): void {
  lookups.version += 1;
  for (const listener of lookups.listeners) {
    listener();
  }
}

function resolveLookup(query: string, hits: ReadonlyArray<SaveHit>): void {
  lookups.pending.delete(query);
  lookups.hits.set(query, hits);
  publish();
}

function useLookup(query: string): SaveLookup {
  useSyncExternalStore(
    (listener) => {
      lookups.listeners.add(listener);
      return () => lookups.listeners.delete(listener);
    },
    () => lookups.version,
  );
  if (!query) {
    return { query, hits: [], searching: false };
  }
  return {
    query,
    hits: lookups.hits.get(query) ?? [],
    searching: lookups.pending.has(query),
  };
}

function input(): HTMLInputElement {
  const element = document.querySelector<HTMLInputElement>(
    '[role="dialog"] input[role="combobox"]',
  );
  if (!element) {
    throw new Error("Missing command input");
  }
  return element;
}

function active(): string | null {
  return input().getAttribute("aria-activedescendant");
}

function optionIds(): Array<string> {
  return [...document.querySelectorAll('[role="option"]')].map((el) => el.id);
}

function optionLabels(): Array<string> {
  return [...document.querySelectorAll('[role="option"]')].map(
    (el) => el.textContent ?? "",
  );
}

function folder(id: string, name: string, parentId: string | null) {
  return {
    id,
    name,
    parentId,
    color: null,
    sortOrder: 0,
    createdAt: new Date(0),
  };
}

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
    );
  });
}

async function pressUntil(id: string) {
  for (let step = 0; step < 40 && active() !== id; step++) {
    await press("ArrowDown");
  }
  expect(active()).toBe(id);
}

function resultsHeight(): number {
  const results = document.querySelector<HTMLElement>("[data-sized]");
  return Number.parseFloat(
    results?.style.getPropertyValue("--results-height") ?? "",
  );
}

describe("command menu", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    bridge.use({
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({}),
        "tags.list": () => [posterTag],
        "tagGroups.list": () => [],
        "clipboard.writeText": () => ({ ok: true }),
        "saves.queryPage": (request) => {
          viewRequests.push(request);
          return {
            ids: viewIds,
            total: viewIds.length,
            nextCursor: null,
            libraryId: "library",
            revision: 0,
          };
        },
      },
    });
    openSave.mockClear();
    clearRecents();
    commandMenu.close();
    selection.clear();
    lookups.hits.clear();
    lookups.pending.clear();
    viewIds = [];
    viewRequests.length = 0;
    addSave("save-1", "Design systems field notes");
    lookups.hits.set("design", [{ id: "save-1", via: "keyword" }]);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    commandMenu.close();
    resultNavigation.setSource({ ids: [] });
    await act(async () => root.unmount());
    host.remove();
  });

  async function open(path = "/") {
    const router = createLibraryTestRouter(path, {
      component: () => (
        <CommandMenuHost useLookup={useLookup} onOpenSave={openSave} />
      ),
      routes: (library) => [
        createRoute({
          getParentRoute: () => library,
          path: "sources/$kind/$id",
        }),
      ],
    });
    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });
    await act(async () => commandMenu.open());
    await nextFrame();
    return input();
  }

  it("opens with navigation and actions", async () => {
    const field = await open();
    expect(document.activeElement).toBe(field);
    expect(document.body.textContent).toContain("Create");
    expect(document.body.textContent).toContain("Import Files");
    expect(document.body.textContent).toContain("Navigate");
    expect(document.body.textContent).toContain("Library");
    expect(document.body.textContent).toContain("Open Settings");
  });

  it("shows recent saves before commands and opens one", async () => {
    const save = addSave("recent-save", "Recently viewed poster");
    await act(async () => root.render(<RecentVisit saveId={save.id} />));

    await open();
    expect(document.body.textContent).toContain("Recent");
    expect(document.body.textContent).toContain("Recently viewed poster");
    expect(active()).toBe("recent:recent-save");
    await press("Enter");
    await nextFrame();
    expect(openSave).toHaveBeenCalledWith("recent-save");
  });

  it("leads with suggested actions for the current selection", async () => {
    selection.set(["save-1"]);
    await open();

    expect(document.body.textContent).toContain("1 Selected");
    expect(document.body.textContent).toContain("Add Tags");
    expect(document.body.textContent).toContain("Move to Trash");
    expect(document.body.textContent).not.toContain("Copy Name");

    await pressUntil("focus:all-actions");
    await press("Enter");
    expect(document.body.textContent).toContain("Copy Name");
    expect(document.body.textContent).toContain("Add Tags");
  });

  it("searches every Save menu action for the selection", async () => {
    selection.set(["save-1"]);
    await open();
    await type("copy name");
    const labels = [...document.querySelectorAll('[role="option"]')].map(
      (el) => el.textContent,
    );
    expect(labels[0]).toContain("Copy Name");
    expect(document.body.textContent).toContain("1 Selected");
  });

  it("finds Save actions nested in a submenu by typing", async () => {
    selection.set(["save-1"]);
    await open();
    await type("copy pond link");
    const first = document.querySelector('[role="option"]');
    expect(first?.textContent).toContain("Copy Pond Link");
    expect(first?.textContent).toContain("Copy Options");
    expect(document.body.textContent).toContain("1 Selected");
  });

  describe("Add to Folders", () => {
    const created: Array<unknown> = [];

    beforeEach(async () => {
      created.length = 0;
      bridge.use({
        query: {
          "folders.list": () => [
            folder("design", "Design", null),
            folder("work", "Work", null),
            folder("refs", "Refs", "work"),
          ],
          "folders.memberships": () => [],
          "folders.createWithSaves": (request) => {
            created.push(request);
            return {
              ...folder("new", request.name, null),
              undoId: null,
            };
          },
        },
      });
      await act(async () => folders.refresh());
      selection.set(["save-1"]);
      await open();
      await type("add to folders");
      await press("Enter");
      expect(document.body.textContent).toContain("Design");
    });

    it("creates a folder named by the search with the Saves in one step", async () => {
      await type("Moodboards");
      expect(optionLabels()).toEqual(["Create “Moodboards”"]);
      await press("Enter");
      await nextFrame();
      await wait(0);
      expect(created).toEqual([
        { name: "Moodboards", parentId: null, saveIds: ["save-1"] },
      ]);
    });

    it("offers Create below partial matches", async () => {
      await type("des");
      expect(optionLabels().at(-1)).toBe("Create “des”");
      expect(optionLabels()[0]).toContain("Design");
    });

    it("hides Create when a folder has the name, nested or in another case", async () => {
      await type("design");
      expect(optionLabels().some((label) => label.startsWith("Create"))).toBe(
        false,
      );
      await type("REFS");
      expect(optionLabels().some((label) => label.startsWith("Create"))).toBe(
        false,
      );
    });

    it("keeps New Folder only while the search is empty", async () => {
      expect(optionLabels()).toContain("New Folder");
      await type("new folder");
      expect(optionLabels()).not.toContain("New Folder");
      expect(optionLabels().at(-1)).toBe("Create “new folder”");
    });
  });

  it("acts on the open Save without a selection", async () => {
    await open("/?save=save-1");
    expect(document.body.textContent).toContain("Current Save");
    expect(document.body.textContent).toContain("Add Tags");
  });

  it("lists Saves from the current view first and searches inside it", async () => {
    addSave("save-2", "Design poster", ["poster"]);
    lookups.hits.set("design", [
      { id: "save-1", via: "keyword" },
      { id: "save-2", via: "keyword" },
    ]);
    await open("/tags/poster");
    await type("design");

    expect(document.body.textContent).toContain("In poster");
    expect(optionIds().indexOf("save:save-2")).toBeLessThan(
      optionIds().indexOf("save:save-1"),
    );
    expect(document.getElementById("search:library")?.textContent).toContain(
      "Search poster",
    );
  });

  it("finds Saves inside the current view that miss the Library's top hits", async () => {
    addSave("save-3", "Archive sheet", ["poster"]);
    viewIds = ["save-3"];
    await open("/tags/poster");
    await type("design");
    await wait(80);

    expect(viewRequests.at(-1)).toMatchObject({
      keywords: "design",
      scope: { tag: "poster" },
    });
    expect(document.getElementById("save:save-3")).not.toBeNull();
    expect(document.body.textContent).toContain("In poster");
  });

  it("searches inside Trash", async () => {
    addSave("save-trashed", "Design leftovers", [], Date.now());
    viewIds = ["save-trashed"];
    await open("/trash");
    await type("design");
    await wait(80);

    expect(viewRequests.at(-1)).toMatchObject({
      scope: { deletedOnly: true },
    });
    expect(document.body.textContent).toContain("In Trash");
    expect(document.getElementById("save:save-trashed")).not.toBeNull();
    expect(document.getElementById("search:library")?.textContent).toContain(
      "Search Trash",
    );
  });

  it("offers the current tag's actions", async () => {
    await open("/tags/poster");
    await wait(0);
    expect(document.body.textContent).toContain("Current Tag");
    expect(document.body.textContent).toContain("Rename Tag");
    expect(document.getElementById("tag:all-actions")).not.toBeNull();
  });

  it("offers actions a page registers", async () => {
    const extra = document.createElement("div");
    const extraRoot = createRoot(extra);
    await act(async () => extraRoot.render(<Registered />));
    await open("/sources/account/acc");
    expect(document.body.textContent).toContain("Current Source");
    expect(document.body.textContent).toContain("Sync Now");
    await act(async () => extraRoot.unmount());
  });

  it("offers Trash actions in Trash", async () => {
    resultNavigation.setSource({ ids: ["trashed"], total: 1 });
    await open("/trash");
    await type("trash");
    expect(document.body.textContent).toContain("Empty Trash");
  });

  it("searches saves and opens the highlighted result with the keyboard", async () => {
    await open();
    await type("design");
    expect(document.body.textContent).toContain("Design systems field notes");
    await pressUntil("save:save-1");
    await press("Enter");
    await nextFrame();
    expect(openSave).toHaveBeenCalledWith("save-1");
    expect(document.querySelector('[role="dialog"][data-open]')).toBeNull();
  });

  it("ranks an exact save title above commands", async () => {
    addSave("save-settings", "Settings");
    lookups.hits.set("settings", [{ id: "save-settings", via: "keyword" }]);
    await open();
    await type("settings");

    const ids = optionIds();
    expect(ids[0]).toBe("save:save-settings");
    expect(ids).toContain("command:settings");
    expect(ids.at(-1)).toBe("search:library");
  });

  it("keeps commands and saves on one query clock", async () => {
    lookups.pending.add("notes");
    await open();
    await type("design");
    expect(optionIds()).toContain("save:save-1");

    await type("notes");
    expect(optionIds()).not.toContain("save:save-1");
    expect(document.body.textContent).toContain("Searching");

    await press("ArrowDown");
    const held = active();
    await act(async () =>
      resolveLookup("notes", [{ id: "save-1", via: "semantic" }]),
    );
    expect(optionIds()).toContain("save:save-1");
    expect(document.body.textContent).not.toContain("Searching");
    expect(active()).toBe(held);
  });

  it("only moves the active row once the pointer travels", async () => {
    await open();
    const first = active();
    const target = document.querySelectorAll<HTMLElement>('[role="option"]')[2];
    if (!target) {
      throw new Error("Missing option");
    }
    const move = (clientX: number, movementX: number) =>
      act(async () => {
        target.dispatchEvent(
          new MouseEvent("mousemove", { bubbles: true, clientX, movementX }),
        );
      });

    await move(100, 0);
    await move(102, 2);
    await move(104, 2);
    expect(active()).toBe(first);

    await move(108, 4);
    expect(active()).toBe(target.id);
  });

  it("opens save actions and steps back to the search", async () => {
    await open();
    await type("design");
    await pressUntil("save:save-1");

    await press("Tab");
    expect(input().value).toBe("");
    expect(document.body.textContent).toContain("Add Tags");
    expect(document.body.textContent).toContain("Move to Trash");
    expect(optionIds()).not.toContain("save:save-1");

    await press("Backspace");
    expect(input().value).toBe("design");
    expect(active()).toBe("save:save-1");

    await press("Tab");
    await press("Escape");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(input().value).toBe("design");
  });

  it("selects a searched Save before running its menu action", async () => {
    await open();
    await type("design");
    await pressUntil("save:save-1");
    await press("Tab");
    await type("copy name");
    await press("Enter");
    await nextFrame();
    expect(selection.snapshot()).toEqual(["save-1"]);
  });

  it("keeps composed text and dead keys from executing a command", async () => {
    await open();
    const initial = active();
    await press("ArrowDown", { isComposing: true });
    await press("Enter", { isComposing: true });
    await press("Enter", { keyCode: 229 });
    await press("Dead");
    expect(active()).toBe(initial);
    expect(openSave).not.toHaveBeenCalled();
  });

  it("resets the query and selection after an external close", async () => {
    await open();
    await type("design");
    await press("ArrowDown");
    await act(async () => commandMenu.toggle());
    // A real browser keeps the popup mounted through its exit animation.
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });
    await act(async () => commandMenu.open());
    await nextFrame();

    expect(input().value).toBe("");
    expect(active()).toBe("command:new-folder");
  });

  it("sizes results from row heights and only grows while typing", async () => {
    await open();
    const resting = resultsHeight();
    expect(resting).toBeGreaterThan(0);
    expect(resting).toBeLessThanOrEqual(370);
    expect(document.querySelector("[data-sized]")).not.toBeNull();

    await type("zzzzqq");
    expect(document.body.textContent).toContain("No results found");
    expect(resultsHeight()).toBe(resting);
  });

  it("shows a save's title and author on one row", async () => {
    await open();
    await type("design");
    const save = document.getElementById("save:save-1");
    expect(save?.textContent).toContain("Design systems field notes");
    expect(save?.textContent).toContain("Pond");
    expect(save?.textContent).not.toContain("·");
  });

  it("dims the active row while the input is unfocused", async () => {
    const field = await open();
    const list = document.getElementById("pond-command-menu-results");
    expect(list?.hasAttribute("data-inactive")).toBe(false);
    await act(async () => field.blur());
    expect(list?.hasAttribute("data-inactive")).toBe(true);
  });
});
