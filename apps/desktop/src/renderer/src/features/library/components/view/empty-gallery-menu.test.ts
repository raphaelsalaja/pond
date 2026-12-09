import type { MenuItemSpec } from "@pond/ui";
import { beforeEach, describe, expect, it } from "vitest";
import { menuLabels } from "@/shared/test/menu-labels";
import { bridge } from "@/shared/test/pond-bridge";
import { buildEmptyGalleryMenu } from "./empty-gallery-menu";

function findItem(
  items: Array<MenuItemSpec>,
  label: string,
): MenuItemSpec | undefined {
  for (const item of items) {
    if ("label" in item && item.label === label) return item;
    if (item.type === "submenu" || item.type === "group") {
      const found = findItem(item.items, label);
      if (found) return found;
    }
  }
  return undefined;
}

function shortcutOf(folderId: string | undefined, label: string) {
  const item = findItem(buildEmptyGalleryMenu(folderId), label);
  return item && "shortcut" in item ? item.shortcut : undefined;
}

describe("empty gallery menu", () => {
  beforeEach(() => {
    bridge.use({
      query: {
        "saves.listBlankDocuments": () => ({ kinds: [], icons: {} }),
      },
    });
  });
  it("shares the New menu spec", () => {
    const labels = menuLabels(buildEmptyGalleryMenu());
    expect(labels.slice(0, 2)).toEqual(["New", "New Folder"]);
    expect(labels).toContain("New Smart Folder");
    expect(labels).toContain("Find Duplicates");
    expect(labels).toContain("New Note");
    expect(labels).toContain("Rescan Library");
    expect(labels).toContain("Verify Integrity");
    expect(labels).toContain("Pinterest");
    expect(labels.join(" ")).toContain("ArtStation");
    expect(labels.join(" ")).toContain("Huaban");
    expect(labels.join(" ")).not.toContain("Plugin");
    expect(labels.join(" ")).not.toContain("…");
  });

  it("creates New Folder inside the open Folder", async () => {
    const created = Promise.withResolvers<unknown>();
    bridge.use({
      query: {
        "saves.listBlankDocuments": () => ({ kinds: [], icons: {} }),
        "folders.create": (input) => {
          created.resolve(input);
          return {
            id: "created",
            name: input.name,
            parentId: input.parentId ?? null,
            color: null,
            sortOrder: 0,
            createdAt: new Date(0),
          };
        },
        "folders.list": () => [],
        "folders.memberships": () => [],
      },
    });
    const item = findItem(buildEmptyGalleryMenu("folder-1"), "New Folder");
    if (!item || !("onClick" in item)) throw new Error("No New Folder item");
    item.onClick?.();
    expect(await created.promise).toEqual({
      name: "Untitled",
      parentId: "folder-1",
    });
  });

  it("leaves out items that only act on the whole Library inside a Folder", () => {
    expect(menuLabels(buildEmptyGalleryMenu("folder-1"))).toEqual([
      "New",
      "New Folder",
      "New Folder from Template",
      "New Note",
      "Import",
      "Import Files",
      "Import Folders",
      "Import from Links",
      "Download Video or Audio",
      "Import from Clipboard",
      "Import Bookmarks",
    ]);
  });

  it("imports files picked from a Folder's menu into that Folder", async () => {
    const imported = Promise.withResolvers<unknown>();
    bridge.use({
      query: {
        "saves.listBlankDocuments": () => ({ kinds: [], icons: {} }),
        "saves.pickImportPaths": () => ({ paths: ["/tmp/poster.png"] }),
        "saves.reviewImportDuplicates": () => ({ candidates: [] }),
        "saves.importFiles": (input) => {
          imported.resolve(input);
          return { ok: true, ids: ["one"] };
        },
      },
    });
    const item = findItem(buildEmptyGalleryMenu("folder-1"), "Import Files");
    if (!item || !("onClick" in item)) throw new Error("No Import Files item");
    item.onClick?.();
    expect(await imported.promise).toEqual({
      paths: ["/tmp/poster.png"],
      folderIds: ["folder-1"],
    });
  });

  it("shows shortcuts only where the keys do the same thing", () => {
    for (const label of [
      "New Folder",
      "Import Files",
      "Import Folders",
      "Import from Links",
      "Download Video or Audio",
    ]) {
      expect(shortcutOf(undefined, label)).toBeTruthy();
      expect(shortcutOf("folder-1", label)).toBeUndefined();
    }
    expect(shortcutOf("folder-1", "New Note")).toBeTruthy();
  });
});
