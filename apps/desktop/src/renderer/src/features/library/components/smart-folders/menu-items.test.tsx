import type { SavedView } from "@pond/schema/db";
import type { Query } from "@pond/schema/filters/types";
import type { MenuItemSpec } from "@pond/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFolderMenuItems } from "@/features/library/components/folder-context-menu";
import { toastManager } from "@/shared/lib/toast";
import { menuLabels } from "@/shared/test/menu-labels";
import { bridge } from "@/shared/test/pond-bridge";
import { entryItems } from "./menu-items";

const design: Query = {
  combinator: "and",
  rules: [{ field: "tags", operator: "some", value: ["design"] }],
};

const moodboard: SavedView = {
  id: "moodboard",
  parentId: null,
  kind: "smart_folder",
  name: "Moodboard",
  query: design,
  question: null,
  sortKey: "savedAt",
  sortDir: "desc",
  layout: null,
  sortOrder: 0,
  createdAt: new Date(0),
};

function smartFolderMenu(): Array<MenuItemSpec> {
  return entryItems({
    view: moodboard,
    views: [moodboard],
    active: false,
    onSelect: vi.fn(),
    onCreated: vi.fn(),
    onRename: vi.fn(),
    onStartRenaming: vi.fn(),
    openEditor: vi.fn(),
    presentation: {},
    quickAccessIds: [],
  });
}

function exportSubmenu(items: Array<MenuItemSpec>): Array<MenuItemSpec> {
  const submenu = items.find(
    (item) => item.type === "submenu" && item.label === "Export",
  );
  if (submenu?.type !== "submenu") throw new Error("No Export submenu");
  return submenu.items;
}

function choose(label: string): void {
  const item = exportSubmenu(smartFolderMenu()).find(
    (entry) => "label" in entry && entry.label === label,
  );
  if (!item || !("onClick" in item) || !item.onClick) {
    throw new Error(`No ${label} item`);
  }
  item.onClick();
}

function folderExportLabels(): Array<string> {
  const noop = vi.fn();
  return menuLabels(
    exportSubmenu(
      buildFolderMenuItems({
        hasChildren: false,
        sameLevelHasChildren: false,
        includeSubfolders: false,
        creating: false,
        onNewFolder: noop,
        onNewSubfolder: noop,
        onNewSubfolderFromTemplate: noop,
        moveItems: [],
        onRename: noop,
        onAutoTag: noop,
        onToggleFolder: noop,
        onToggleSameLevel: noop,
        onToggleAll: noop,
        onDuplicate: noop,
        onSaveAsTemplate: noop,
        onExportFiles: noop,
        onExportFilesZip: noop,
        onExportCsv: noop,
        onExportEaglePackage: noop,
        onExportPackage: noop,
        onExportSharePage: noop,
        onCreateShareLink: noop,
        onCopyToLibrary: noop,
        onCreateCanvas: noop,
        onOpenInExplore: noop,
        canvasItems: [],
        onToggleSubfolders: noop,
        onCustomize: noop,
        onRemove: noop,
      }),
    ),
  );
}

/** Resolves with the title of the next toast Pond shows. */
function nextToastTitle(): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const stop = toastManager[" subscribe"]((event) => {
    if (event.action !== "add") return;
    stop();
    resolve(String(event.options.title));
  });
  return promise;
}

afterEach(() => {
  toastManager.close();
  bridge.reset();
});

describe("Smart Folder export", () => {
  it("offers the same exports as a Folder", () => {
    expect(menuLabels(exportSubmenu(smartFolderMenu()))).toEqual(
      folderExportLabels(),
    );
    expect(folderExportLabels()).toContain("Create Share Link");
  });

  it("exports a Share Page of the Saves it matches, named after the Smart Folder", async () => {
    const exported = Promise.withResolvers<{
      ids: Array<string>;
      folderId?: string;
      savedViewId?: string;
    }>();
    bridge.use({
      query: {
        "saves.queryIds": () => ({
          ids: ["a", "b"],
          revision: 1,
          libraryId: "library",
        }),
        "saves.exportSharePage": (input) => {
          exported.resolve(input);
          return { ok: true, exported: 2, path: "/exports/Moodboard" };
        },
      },
    });

    choose("Export Share Page");

    expect(await exported.promise).toEqual({
      ids: ["a", "b"],
      folderId: undefined,
      savedViewId: "moodboard",
    });
  });

  it("says so and exports nothing when the Smart Folder matches no Saves", async () => {
    bridge.use({
      query: {
        "saves.queryIds": () => ({
          ids: [],
          revision: 1,
          libraryId: "library",
        }),
      },
    });
    const toast = nextToastTitle();

    choose("Export Pond Package");

    expect(await toast).toBe("This Smart Folder has no Saves.");
  });

  it("asks for a Share Host before it creates a Share Link", async () => {
    bridge.use({
      query: {
        "saves.queryIds": () => ({
          ids: ["a"],
          revision: 1,
          libraryId: "library",
        }),
        "shareHost.get": () => ({ host: null }),
      },
    });
    const toast = nextToastTitle();

    choose("Create Share Link");

    expect(await toast).toBe("Set Up a Share Host First");
  });
});
