import { MANUAL_NOT_SENSITIVE_MODEL } from "@pond/schema/content-safety";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import type { ConversionJob } from "@shared/conversion-contracts";
import type { QueryInput, QueryResult } from "@shared/query-contracts";
import { act, createElement, isValidElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import "@/app/effects/save-library-bridge";
import { openLibraryAt } from "@/app/test/library-router";
import {
  closeConversionDialog,
  conversionDialogStore,
} from "@/features/library/state/conversion-dialog";
import {
  closeFolderPicker,
  folderPickerStore,
} from "@/features/library/state/folder-picker";
import { folders } from "@/features/library/state/folders";
import {
  resetFilters,
  setSearchDraft,
  setSort,
} from "@/features/library/state/view-store";
import { buildViewerMenu } from "@/features/saves/components/viewers/media-viewer/lib/menu";
import { pool } from "@/features/saves/state/pool";
import { selection } from "@/features/saves/state/selection";
import {
  closeThumbnailViewer,
  thumbnailViewerStore,
} from "@/features/saves/state/thumbnail-viewer";
import type { Save } from "@/features/saves/types";
import { pathForLibraryNav } from "@/shared/lib/library-nav";
import { REVEAL_LABEL } from "@/shared/lib/platform";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import {
  menuLabelsWithoutIcons,
  topLevelMenuLabels as topLevelLabels,
  menuLabels as visibleLabels,
} from "@/shared/test/menu-labels";
import { bridge } from "@/shared/test/pond-bridge";
import {
  buildSaveDetailMenu,
  buildSaveExportPopup,
  buildSaveMenu,
  contextMenuSaves,
  openWithKind,
} from "./menu";
import type { OpenWithApp } from "./menu";
import { createSaveMenuContext } from "./menu/context";
import { buildExportItems, exportWebp } from "./menu/export";

function sectionItems(
  items: Array<MenuItemSpec>,
  label: string,
): Array<MenuItemSpec> | null {
  for (const item of items) {
    if (
      (item.type === "submenu" || item.type === "group") &&
      item.label === label &&
      !item.hidden
    ) {
      return item.items;
    }
  }
  return null;
}

function checkboxLabeled(items: Array<MenuItemSpec>, label: string) {
  for (const item of items) {
    if (item.type === "checkbox" && item.label === label) return item;
  }
  throw new Error(`Missing ${label}`);
}

function containsSubmenu(items: Array<MenuItemSpec>): boolean {
  return items.some((item) => {
    if (item.type === "submenu") return true;
    return item.type === "group" ? containsSubmenu(item.items) : false;
  });
}

function visibleLeafItems(items: Array<MenuItemSpec>): Array<MenuItemSpec> {
  return items.flatMap((item) => {
    if ("hidden" in item && item.hidden) return [];
    if (item.type === "group") return visibleLeafItems(item.items);
    if (
      item.type === "separator" ||
      item.type === "custom" ||
      item.type === "submenu"
    ) {
      return [];
    }
    return [item];
  });
}

function fileSave(overrides: Partial<Save> = {}): Save {
  return {
    id: "file-save",
    source: "twitter",
    sourceId: "file-save",
    url: "https://example.test/file",
    title: "File",
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: "file",
    files: [
      {
        kind: "file",
        path: "reference.psd",
        mimeType: "image/vnd.adobe.photoshop",
        sha256: "abc",
        size: 1,
      },
    ],
    tags: [],
    savedAt: 0,
    createdAt: 0,
    deletedAt: null,
    ...overrides,
  };
}

function videoSave(): Save {
  return fileSave({
    mediaType: "video",
    files: [
      {
        kind: "video",
        path: "video-1.mp4",
        mimeType: "video/mp4",
        sha256: "mp4",
        size: 100,
      },
    ],
  });
}

function photoSave(id: string): Save {
  return fileSave({
    id,
    sourceId: id,
    mediaType: "image",
    files: [
      {
        kind: "image",
        path: "photo.jpg",
        mimeType: "image/jpeg",
        sha256: `${id}-photo`,
        size: 1,
      },
      {
        kind: "thumbnail",
        path: "photo_thumbnail.png",
        mimeType: "image/png",
        sha256: `${id}-thumbnail`,
        size: 1,
      },
    ],
  });
}

function noteSave(): Save {
  return fileSave({
    id: "note-save",
    source: "local",
    sourceId: "note-save",
    url: undefined,
    title: "Note",
    mediaType: "text",
    files: [
      {
        kind: "text_file",
        path: "note.md",
        mimeType: "text/markdown",
        sha256: "note",
        size: 6,
      },
      {
        kind: "thumbnail",
        path: "thumbnail.png",
        mimeType: "image/png",
        sha256: "note-thumbnail",
        size: 1,
      },
    ],
  });
}

function textSave(): Save {
  return fileSave({
    id: "text-save",
    source: "web",
    sourceId: "text-save",
    url: "https://example.test/article",
    title: "Article",
    mediaType: "text",
    files: [
      {
        kind: "text_file",
        path: "article.txt",
        mimeType: "text/plain",
        sha256: "text",
        size: 6,
      },
    ],
  });
}

const IMAGE_ONLY_EXPORTS = [
  "Export Converted Files",
  "Compress Images",
  "Image Tools",
  "Export as WebP",
  "Convert to PNG",
  "Convert to JPG",
];

function conversionJob(id: string): ConversionJob {
  return {
    id,
    kind: "compression",
    status: "running",
    completed: 0,
    total: 1,
    progress: 0,
    currentId: null,
    directory: "",
    outputs: [],
    changed: 0,
    skipped: 0,
    failed: 0,
    bytesBefore: 0,
    bytesAfter: 0,
    error: null,
  };
}

afterEach(async () => {
  selection.clear();
  pool.clear();
  closeConversionDialog();
  closeThumbnailViewer();
  bridge.use({
    query: {
      "folders.list": () => [],
      "folders.memberships": () => [],
    },
  });
  await folders.refresh();
});

function previewOpenWithApps(): Array<OpenWithApp> {
  return [
    {
      name: "Preview.app",
      path: "/System/Applications/Preview.app",
      icon: "data:image/png;base64,aaa",
      isDefault: true,
    },
    {
      name: "Photomator.app",
      path: "/Applications/Photomator.app",
      icon: null,
      isDefault: false,
    },
  ];
}

function posterOnly(id: string): Save {
  return fileSave({
    id,
    sourceId: id,
    mediaType: "video",
    files: [
      {
        kind: "poster",
        path: "poster.jpg",
        mimeType: "image/jpeg",
        sha256: id,
        size: 1,
      },
    ],
  });
}

function row(id: string, parentId: string | null) {
  return {
    id,
    name: id,
    parentId,
    color: null,
    sortOrder: 0,
    createdAt: new Date(),
  };
}

const reorder = (pinnedIds: Array<string> = []) =>
  sectionItems(
    buildSaveMenu(fileSave(), { clipboardEmpty: true, pinnedIds }),
    "Reorder",
  );

function checkedFolders(ids: Array<string>) {
  const items = buildSaveMenu(
    ids.map((id) => fileSave({ id })),
    { clipboardEmpty: true },
  );
  return (sectionItems(items, "Add to Folders") ?? []).flatMap((item) =>
    item.type === "checkbox" && item.checked ? [item.label] : [],
  );
}

describe("buildSaveMenu", () => {
  it("moves Saves from the keyboard in a Folder's Custom Order", async () => {
    const moves: Array<QueryInput<"folders.arrangeSaves">> = [];
    bridge.use({
      query: {
        "folders.arrangeSaves": (input) => {
          moves.push(input);
          return { ok: true };
        },
      },
    });
    await openLibraryAt("/folders/refs");
    expect(reorder()).toBeNull();

    setSort({ key: "manual", dir: "desc" });
    const items = reorder() ?? [];
    expect(visibleLabels(items)).toEqual([
      "Move to Start",
      "Move Earlier",
      "Move Later",
      "Move to End",
    ]);
    for (const item of items) if ("onClick" in item) item.onClick?.();
    expect(moves.map((move) => move.target)).toEqual([
      "start",
      "earlier",
      "later",
      "end",
    ]);
    expect(moves[0]).toMatchObject({
      folderId: "refs",
      saveIds: ["file-save"],
    });
    expect(reorder(["file-save"])).toBeNull();

    setSearchDraft("poster");
    expect(reorder()).toBeNull();
    resetFilters();
    await openLibraryAt("/");
    expect(reorder()).toBeNull();
    setSort({ key: "savedAt", dir: "desc" });
  });

  it("keeps the detail menu focused on file actions", () => {
    const items = buildSaveDetailMenu(fileSave(), {
      clipboardEmpty: true,
      openWithApps: previewOpenWithApps(),
      opened: true,
    });

    expect(topLevelLabels(items)).toEqual([
      "Open in New Window",
      "Open With",
      REVEAL_LABEL,
      "Show in Explore",
      "View Thumbnail",
      "Replace File",
      "Export",
      "Share",
      "Copy",
      "Move to Trash",
    ]);
    const exportItem = items.find(
      (item) => "label" in item && item.label === "Export",
    );
    if (!exportItem || !("onClick" in exportItem)) {
      throw new Error("Missing Export action");
    }
    exportItem.onClick?.();
    expect(conversionDialogStore.state?.mode).toBe("files");
    expect(topLevelLabels(sectionItems(items, "Open With") ?? [])).toEqual([
      "Default App",
      "Photomator.app",
    ]);
    const detailCopyItems = sectionItems(items, "Copy") ?? [];
    expect(topLevelLabels(detailCopyItems)).toEqual([
      "Copy Name",
      "Copy",
      "Copy URL",
      "Copy Prompt",
      "Copy File Path",
    ]);
    expect(visibleLabels(detailCopyItems)).toEqual([
      "Copy Name",
      "Copy",
      "Copy URL",
      "Copy Prompt",
      "Copy File Path",
      "Copy as Base64",
      "Copy Pond Link",
    ]);
    const copyIcons = visibleLeafItems(detailCopyItems).map((item) =>
      "icon" in item && isValidElement(item.icon) ? item.icon.type : null,
    );
    expect(copyIcons).not.toContain(null);
    expect(new Set(copyIcons).size).toBe(copyIcons.length);
    expect(
      items
        .filter((item) => item.type === "submenu")
        .every((item) => !containsSubmenu(item.items)),
    ).toBe(true);
    expect(visibleLabels(items)).not.toEqual(
      expect.arrayContaining([
        "Add Tags",
        "Add to Folders",
        "Add to Multiple Folders",
        "Add to Other Library",
        "Rename",
        "Paste Tags",
        "Find Duplicates",
        "Merge Duplicates",
        "Copy Save ID",
        "Thumbnail",
        "Re-analyze Colors",
        "Navigator",
      ]),
    );
  });

  it("corrects a sensitive result from the save menu and can mark it again", async () => {
    bridge.use({ query: { "saves.patchDerived": () => ({ ok: true }) } });
    const save = fileSave({
      mediaType: "image",
      sensitiveScore: 0.99,
      sensitiveModel: "model@revision",
      files: [
        {
          kind: "image",
          path: "image.jpg",
          mimeType: "image/jpeg",
          sha256: "abc",
          size: 1,
        },
      ],
    });
    pool.upsert(save);
    const items = buildSaveMenu(save, { clipboardEmpty: true });
    const action = checkboxLabeled(items, "Sensitive Content");
    expect(action.checked).toBe(true);
    expect(
      visibleLabels(buildSaveDetailMenu(save, { clipboardEmpty: true })),
    ).toContain("Sensitive Content");
    action.onCheckedChange?.(false);
    expect(pool.get(save.id)?.sensitiveScore).toBe(0);
    expect(pool.get(save.id)?.sensitiveModel).toBe(MANUAL_NOT_SENSITIVE_MODEL);
    expect(window.pond.query).toHaveBeenCalledWith("saves.patchDerived", {
      id: save.id,
      patch: {
        sensitiveScore: 0,
        sensitiveModel: MANUAL_NOT_SENSITIVE_MODEL,
      },
    });

    const corrected = pool.get(save.id);
    if (!corrected) throw new Error("Missing corrected Save");
    const again = buildSaveMenu(corrected, { clipboardEmpty: true });
    const restore = checkboxLabeled(again, "Sensitive Content");
    expect(restore.checked).toBe(false);
    restore.onCheckedChange?.(true);
    expect(pool.get(save.id)?.sensitiveScore).toBe(1);
    expect(
      visibleLabels(
        buildSaveMenu({ ...corrected, deletedAt: 5 }, { clipboardEmpty: true }),
      ),
    ).not.toContain("Sensitive Content");
    expect(
      visibleLabels(buildSaveMenu(fileSave(), { clipboardEmpty: true })),
    ).not.toContain("Sensitive Content");
  });

  it("offers to create a folder from the current selection", () => {
    const items = buildSaveMenu(
      [fileSave({ id: "one" }), fileSave({ id: "two" })],
      { clipboardEmpty: true },
    );

    expect(visibleLabels(items)).toContain("New Folder with 2 Saves");
  });

  it("offers detached references for video originals but not batch selections or documents", () => {
    const video = fileSave({
      files: [
        {
          kind: "video",
          path: "clip.mp4",
          mimeType: "video/mp4",
          sha256: "video",
          size: 42,
        },
      ],
    });
    expect(
      visibleLabels(buildSaveMenu(video, { clipboardEmpty: true })),
    ).toContain("Open in New Window");
    expect(
      visibleLabels(
        buildSaveMenu([video, { ...video, id: "second" }], {
          clipboardEmpty: true,
        }),
      ),
    ).not.toContain("Open in New Window");
    const document = fileSave({
      files: [
        {
          kind: "file",
          path: "document.pdf",
          mimeType: "application/pdf",
          sha256: "pdf",
          size: 12,
        },
      ],
    });
    expect(
      visibleLabels(buildSaveMenu(document, { clipboardEmpty: true })),
    ).not.toContain("Open in New Window");
  });

  it("builds the dedicated export popup", () => {
    expect(
      visibleLabels(
        buildSaveExportPopup(fileSave(), {
          clipboardEmpty: true,
          fileIndex: 0,
          opened: true,
        }),
      ),
    ).toEqual([
      "Export Files",
      "Export Files as ZIP",
      "Export Converted Files",
      "Export Eagle Package",
      "Export to CSV",
    ]);
  });

  it("offers lossless and quality compression for supported images", () => {
    const save = fileSave({
      mediaType: "image",
      files: [
        {
          kind: "image",
          path: "image.png",
          mimeType: "image/png",
          sha256: "png",
          size: 100,
        },
      ],
    });
    const items = buildSaveMenu(save, { clipboardEmpty: true });
    const exports = sectionItems(items, "Export") ?? [];
    const compression = sectionItems(exports, "Compress Images");
    expect(topLevelLabels(exports)).toContain("Compress Images");
    expect(topLevelLabels(compression ?? [])).toEqual([
      "Convert to WebP",
      "Lossless",
      "Quality 85",
    ]);
  });

  it("confirms before replacing videos with compressed copies", async () => {
    bridge.use({
      query: {
        "conversion.compressVideos": () => conversionJob("job-1"),
        "conversion.status": () => null,
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Dialog.Host)));
    try {
      const items = buildSaveMenu(videoSave(), { clipboardEmpty: true });
      const exports = sectionItems(items, "Export") ?? [];
      const compress = visibleLeafItems(exports).find(
        (item) => "label" in item && item.label === "Compress Videos",
      );
      if (!compress || !("onClick" in compress)) {
        throw new Error("Missing Compress Videos");
      }

      await act(async () => compress.onClick?.());

      expect(window.pond.query).not.toHaveBeenCalled();
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("can't be undone");
      const confirmButton = [
        ...(dialog?.querySelectorAll("button") ?? []),
      ].find((button) => button.textContent === "Compress");
      if (!confirmButton) {
        throw new Error("Missing Compress button");
      }
      await act(async () => confirmButton.click());
      expect(window.pond.query).toHaveBeenCalledWith(
        "conversion.compressVideos",
        { ids: ["file-save"], quality: "balanced" },
      );
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("offers Compress Videos only on macOS", () => {
    const context = createSaveMenuContext(videoSave(), {
      clipboardEmpty: true,
    });
    if (!context) {
      throw new Error("Missing menu context");
    }
    expect(topLevelLabels(buildExportItems(context, true))).toContain(
      "Compress Videos",
    );
    expect(topLevelLabels(buildExportItems(context, false))).not.toContain(
      "Compress Videos",
    );
  });

  it("shows the whole post from a split Save", async () => {
    const router = await openLibraryAt("/");
    const options = {
      clipboardEmpty: true,
      openWithApps: previewOpenWithApps(),
    };
    expect(topLevelLabels(buildSaveMenu(fileSave(), options))).not.toContain(
      "Show Post",
    );
    const items = buildSaveMenu(
      fileSave({
        rawJson: {
          capture: {
            id: "DAbC",
            source: "twitter",
            url: "https://example.test/file",
            media: [],
          },
          extractorId: "twitter",
          extractedAt: "2026-11-14T00:00:00.000Z",
          split: { sourceId: "DAbC", media: [1] },
        },
      }),
      options,
    );
    const showPost = items.find(
      (item) => "label" in item && item.label === "Show Post",
    );
    if (!showPost || !("onClick" in showPost)) {
      throw new Error("Missing Show Post action");
    }
    showPost.onClick?.();
    expect(router.history.location.pathname).toBe(
      pathForLibraryNav({ kind: "post", key: "twitter:DAbC" }),
    );
  });

  it("keeps common actions flat and reserves submenus for option families", () => {
    const items = buildSaveMenu(fileSave(), {
      clipboardEmpty: true,
      openWithApps: previewOpenWithApps(),
    });

    expect(topLevelLabels(items)).toEqual([
      "Open Save",
      "Open in New Window",
      "Open with Default App",
      "Open With",
      REVEAL_LABEL,
      "Open Original in Browser",
      "Replace File",
      "Add to Inbox",
      "Add Tags",
      "Add to Folders",
      "Add to Multiple Folders",
      "Add to Canvas",
      "Add to Other Library",
      "Export",
      "Share",
      "Favorite",
      "Paste Tags",
      "Find Duplicates",
      "Merge Duplicates",
      "Copy Name",
      "Copy",
      "Copy URL",
      "Copy Prompt",
      "Copy File Path",
      "Copy Options",
      "Copy Save ID",
      "Thumbnail",
      "Refresh from Source",
      "Search by Image",
      "Fish",
      "More",
      "Move to Trash",
    ]);
    expect(visibleLabels(sectionItems(items, "Fish") ?? [])).toEqual([
      "Add to Chat",
      "Apply Suggested Tags",
      "Caption Images",
      "Extract Text",
      "Transcribe Media",
      "Check Sensitive Content",
    ]);
    expect(topLevelLabels(sectionItems(items, "Open With") ?? [])).toEqual([
      "Preview.app (Default)",
      "Photomator.app",
    ]);
    const reverseSearchItems = sectionItems(items, "Search by Image") ?? [];
    expect(visibleLabels(reverseSearchItems)).toEqual([
      "Google Lens",
      "Yandex",
      "Bing",
      "TinEye",
      "SauceNAO",
    ]);
    const visibleReverseSearchItems = reverseSearchItems.filter(
      (item) => !("hidden" in item) || !item.hidden,
    );
    expect(
      visibleReverseSearchItems.every(
        (item) => "icon" in item && isValidElement(item.icon),
      ),
    ).toBe(true);
    expect(
      visibleReverseSearchItems
        .slice(0, 5)
        .every(
          (item) =>
            "icon" in item &&
            isValidElement(item.icon) &&
            item.icon.type === "img",
        ),
    ).toBe(true);
    expect(visibleLabels(sectionItems(items, "Export") ?? [])).toEqual([
      "Export Files",
      "Export Files as ZIP",
      "Export Converted Files",
      "Export Eagle Package",
      "Export Pond Package",
      "Export Share Page",
      "Create Share Link",
      "Export to CSV",
    ]);
    expect(visibleLabels(sectionItems(items, "More") ?? [])).toEqual([
      "Rebuild Search Index",
      "Rebuild Visual Index",
      "Change Extension",
    ]);
    expect(visibleLabels(sectionItems(items, "Thumbnail") ?? [])).toEqual([
      "View Thumbnail",
      "Set Thumbnail from File",
      "Set Thumbnail from Clipboard",
      "Reset Thumbnail",
      "Thumbnail Background",
      "None",
      "Black",
      "Gray",
      "White",
      "Grid",
    ]);
  });

  it("does not use ellipses in action labels", () => {
    const labels = visibleLabels(
      buildSaveMenu(fileSave(), {
        clipboardEmpty: true,
        openWithApps: previewOpenWithApps(),
      }),
    );

    expect(labels.filter((label) => label.includes("…"))).toEqual([]);
  });

  it("keeps opening actions available before apps are listed", () => {
    const items = buildSaveMenu(fileSave(), {
      clipboardEmpty: true,
      openWithApps: [],
    });
    expect(topLevelLabels(items)).toContain("Open with Default App");
    expect(visibleLabels(items)).not.toContain("Open With");
  });

  it("keys Open With kind from mime type then extension", () => {
    expect(openWithKind(fileSave())).toBe("image/vnd.adobe.photoshop");
    expect(
      openWithKind(
        fileSave({
          files: [
            {
              kind: "file",
              path: "shot.PNG",
              mimeType: null,
              sha256: "abc",
              size: 1,
            },
          ],
        }),
      ),
    ).toBe(".png");
  });

  it("lists apps in Open With with the default marked", () => {
    const items = buildSaveMenu(fileSave(), {
      clipboardEmpty: true,
      openWithApps: previewOpenWithApps(),
    });
    expect(topLevelLabels(sectionItems(items, "Open With") ?? [])).toEqual([
      "Preview.app (Default)",
      "Photomator.app",
    ]);
    const preview = sectionItems(items, "Open With")?.find(
      (item) => "label" in item && item.label === "Preview.app (Default)",
    );
    expect(preview && "icon" in preview ? preview.icon : null).toBeTruthy();
  });

  it("builds the nested save menu for a video", () => {
    const save = fileSave({
      id: "video-save",
      sourceId: "video-save",
      url: "https://example.test/video",
      title: null,
      mediaType: "video",
      files: [
        {
          kind: "video",
          path: "clip.mp4",
          mimeType: "video/mp4",
          sha256: "abc",
          size: 1,
        },
      ],
    });

    expect(
      visibleLabels(buildSaveMenu(save, { clipboardEmpty: true })),
    ).toEqual(
      expect.arrayContaining(["Copy Video", "Copy File Path", "Copy URL"]),
    );
  });

  it("hides Copy URL for a Save with no source, leaving Copy Pond Link", () => {
    const save = fileSave({ source: "local", url: "pond:local/file-save" });
    const labels = visibleLabels(buildSaveMenu(save, { clipboardEmpty: true }));

    expect(labels).not.toContain("Copy URL");
    expect(labels).toContain("Copy Pond Link");
  });

  it("offers Download Video for a video save without a video file", () => {
    const save = fileSave({
      id: "poster-only",
      sourceId: "poster-only",
      mediaType: "video",
      files: [
        {
          kind: "poster",
          path: "poster.jpg",
          mimeType: "image/jpeg",
          sha256: "abc",
          size: 1,
        },
      ],
    });
    const labels = visibleLabels(buildSaveMenu(save, { clipboardEmpty: true }));
    expect(labels).toContain("Download Video");
    expect(labels).not.toContain("Remove Video");
  });

  it("offers Remove Video when the video file is present", () => {
    const save = fileSave({
      id: "downloaded",
      sourceId: "downloaded",
      mediaType: "video",
      files: [
        {
          kind: "video",
          path: "clip.mp4",
          mimeType: "video/mp4",
          sha256: "abc",
          size: 1,
        },
      ],
    });
    const labels = visibleLabels(buildSaveMenu(save, { clipboardEmpty: true }));
    expect(labels).toContain("Remove Video");
    expect(labels).not.toContain("Download Video");
  });

  it("offers Download Video for a batch of poster-only video saves", () => {
    const labels = visibleLabels(
      buildSaveMenu([posterOnly("first"), posterOnly("second")], {
        clipboardEmpty: true,
      }),
    );
    expect(labels).toContain("Download Video");
    expect(labels).not.toContain("Remove Video");
  });

  it("marks trash actions as destructive", () => {
    const liveItems = buildSaveMenu(fileSave(), { clipboardEmpty: true });
    expect(
      liveItems.find(
        (item) => "label" in item && item.label === "Move to Trash",
      ),
    ).toMatchObject({ variant: "destructive" });

    const trashedItems = buildSaveMenu(fileSave({ deletedAt: 1 }), {
      clipboardEmpty: true,
    });
    expect(
      trashedItems.find(
        (item) => "label" in item && item.label === "Delete Forever",
      ),
    ).toMatchObject({ variant: "destructive" });
  });

  it("offers Reset Thumbnail for any save with an original, thumbnail or not", () => {
    const save = fileSave({
      source: "local",
      url: "pond:local/file-save",
      files: [{ kind: "file", path: "asset.zip", sha256: "a", size: 1 }],
    });
    const items = buildSaveMenu(save, { clipboardEmpty: true });
    expect(visibleLabels(items)).toContain("Reset Thumbnail");
    expect(
      sectionItems(items, "Thumbnail")?.find(
        (item) => "label" in item && item.label === "Reset Thumbnail",
      ),
    ).toMatchObject({ variant: "destructive" });
  });

  it("does not expose a card-only thumbnail as an original file", () => {
    const save = fileSave({
      id: "thumbnail-only",
      source: "local",
      sourceId: "thumbnail-only",
      url: "pond:local/thumbnail-only",
      title: "Thumbnail",
      mediaType: "link",
      files: [
        {
          kind: "thumbnail",
          path: "thumb.png",
          mimeType: "image/png",
          sha256: "b",
          size: 1,
        },
      ],
    });
    const labels = visibleLabels(buildSaveMenu(save, { clipboardEmpty: true }));
    expect(labels).not.toContain("Open with Default App");
    expect(labels).not.toContain("Export Files");
    expect(labels).toContain("Export to CSV");
    expect(labels).not.toContain("Reset Thumbnail");
    expect(labels).toContain("Rename");
  });

  it("opens the card thumbnail from the Thumbnail submenu", () => {
    const save = photoSave("photo");
    const viewThumbnail = sectionItems(
      buildSaveMenu(save, { clipboardEmpty: true }),
      "Thumbnail",
    )?.find((item) => "label" in item && item.label === "View Thumbnail");
    if (
      !viewThumbnail ||
      !("onClick" in viewThumbnail) ||
      viewThumbnail.hidden
    ) {
      throw new Error("Missing View Thumbnail");
    }

    viewThumbnail.onClick?.();
    expect(thumbnailViewerStore.state?.saveId).toBe("photo");
  });

  it("opens the card thumbnail from the Save Actions menu", () => {
    const items = buildSaveDetailMenu(photoSave("photo"), {
      clipboardEmpty: true,
      opened: true,
    });
    const viewThumbnail = items.find(
      (item) => "label" in item && item.label === "View Thumbnail",
    );
    if (
      !viewThumbnail ||
      !("onClick" in viewThumbnail) ||
      viewThumbnail.hidden
    ) {
      throw new Error("Missing View Thumbnail");
    }

    viewThumbnail.onClick?.();
    expect(thumbnailViewerStore.state?.saveId).toBe("photo");
  });

  it("does not offer View Thumbnail for several Saves", () => {
    const labels = visibleLabels(
      buildSaveMenu([photoSave("first"), photoSave("second")], {
        clipboardEmpty: true,
      }),
    );
    expect(labels).not.toContain("View Thumbnail");
  });

  it("hides View Thumbnail when the card shows no image", () => {
    const archive = fileSave({
      id: "archive",
      source: "local",
      url: "pond:local/archive",
      files: [{ kind: "file", path: "asset.zip", sha256: "a", size: 1 }],
    });
    const empty = fileSave({ id: "empty", mediaType: "text", files: [] });

    for (const save of [archive, empty]) {
      expect(
        visibleLabels(buildSaveMenu(save, { clipboardEmpty: true })),
      ).not.toContain("View Thumbnail");
      expect(
        topLevelLabels(
          buildSaveDetailMenu(save, { clipboardEmpty: true, opened: true }),
        ),
      ).not.toContain("View Thumbnail");
    }
  });

  it("hides Open Save when the save is already open", () => {
    const labels = visibleLabels(
      buildSaveMenu(fileSave(), { clipboardEmpty: true, opened: true }),
    );
    expect(labels).not.toContain("Open Save");
    expect(labels).not.toContain("Pin Preview");
  });

  it("hides Open Save when several saves are selected", () => {
    const labels = visibleLabels(
      buildSaveMenu([fileSave(), fileSave({ id: "other" })], {
        clipboardEmpty: true,
      }),
    );
    expect(labels).not.toContain("Open Save");
    expect(labels).toContain("Open with Default App");
  });

  it("lists the folder tree under Add to Folders and checks folders the save is in", async () => {
    bridge.use({
      query: {
        "folders.list": () => [
          row("Refs", null),
          row("Shots", "Refs"),
          row("Inbox", null),
        ],
        "folders.memberships": () => [
          { saveId: "file-save", folderId: "Refs" },
        ],
      },
    });
    await folders.refresh();
    const items =
      sectionItems(
        buildSaveMenu(fileSave(), { clipboardEmpty: true }),
        "Add to Folders",
      ) ?? [];
    expect(visibleLabels(items)).toEqual([
      "Inbox",
      "Refs",
      "Refs",
      "Shots",
      "New Folder",
    ]);
    const refs = sectionItems(items, "Refs") ?? [];
    expect(refs[0]).toMatchObject({ type: "checkbox", checked: true });
    expect(refs[2]).toMatchObject({ label: "Shots", checked: false });
  });

  it("checks a folder only when every selected Save is in it", async () => {
    bridge.use({
      query: {
        "folders.list": () => [row("Every", null), row("Some", null)],
        "folders.memberships": () => [
          { saveId: "first", folderId: "Every" },
          { saveId: "first", folderId: "Some" },
          { saveId: "first", folderId: "Deleted" },
          { saveId: "second", folderId: "Every" },
        ],
      },
    });
    await folders.refresh();
    expect(checkedFolders(["first", "second"])).toEqual(["Every"]);
    expect(checkedFolders(["first", "first"])).toEqual(["Every", "Some"]);
    expect(checkedFolders(["first", "unfiled"])).toEqual([]);
  });

  it("reads the folder list no more often for a larger selection", async () => {
    let reads = 0;
    const counted = {
      ...row("Refs", null),
      get id() {
        reads += 1;
        return "Refs";
      },
    };
    const ids = Array.from({ length: 50 }, (_, index) => `save-${index}`);
    bridge.use({
      query: {
        "folders.list": () => [counted],
        "folders.memberships": () =>
          ids.map((saveId) => ({ saveId, folderId: "Refs" })),
      },
    });
    await folders.refresh();
    const readsFor = (count: number) => {
      reads = 0;
      buildSaveMenu(
        ids.slice(0, count).map((id) => fileSave({ id })),
        { clipboardEmpty: true },
      );
      return reads;
    };
    const few = readsFor(2);
    expect(few).toBeGreaterThan(0);
    expect(readsFor(50)).toBe(few);
  });

  it("opens the multi-folder picker from the menu", () => {
    closeFolderPicker();
    const items = buildSaveMenu(fileSave(), { clipboardEmpty: true });
    const action = visibleLeafItems(items).find(
      (item) => "label" in item && item.label === "Add to Multiple Folders",
    );
    expect(action).toMatchObject({
      shortcut: shortcutGlyphs("save.assign-multiple-folders"),
    });
    if (!action || !("onClick" in action)) {
      throw new Error("Missing Add to Multiple Folders action");
    }
    action.onClick?.();
    expect(folderPickerStore.state.mode).toBe("multiple");
    expect(folderPickerStore.state.ids.length).toBeGreaterThan(0);
    closeFolderPicker();
  });

  it("processes and snoozes a Save waiting in the Inbox", () => {
    const items = buildSaveMenu(fileSave({ inboxState: "review" }), {
      clipboardEmpty: true,
    });
    expect(topLevelLabels(items)).toEqual(
      expect.arrayContaining(["Mark Processed", "Snooze", "Remove from Inbox"]),
    );
    expect(topLevelLabels(items)).not.toContain("Add to Inbox");
    const markProcessed = visibleLeafItems(items).find(
      (item) => "label" in item && item.label === "Mark Processed",
    );
    expect(markProcessed).toMatchObject({ shortcut: ["P"] });
    expect(visibleLabels(sectionItems(items, "Snooze") ?? [])).toContain(
      "Choose Date and Time",
    );
  });

  it("brings a snoozed Save back without leaving the Trash in the Inbox", () => {
    const snoozed = topLevelLabels(
      buildSaveMenu(fileSave({ inboxState: "snoozed" }), {
        clipboardEmpty: true,
      }),
    );
    expect(snoozed).toEqual(
      expect.arrayContaining(["Mark Processed", "Return to Inbox"]),
    );
    const trashed = topLevelLabels(
      buildSaveMenu(fileSave({ inboxState: "review", deletedAt: 1 }), {
        clipboardEmpty: true,
      }),
    );
    expect(trashed).not.toContain("Mark Processed");
    expect(trashed).not.toContain("Add to Inbox");
  });

  it("hides Fish for trashed saves", () => {
    expect(
      topLevelLabels(
        buildSaveMenu(fileSave({ deletedAt: 1 }), { clipboardEmpty: true }),
      ),
    ).not.toContain("Fish");
  });

  it("hides organization actions for trashed saves", () => {
    const trashed = topLevelLabels(
      buildSaveMenu(fileSave({ deletedAt: 1 }), { clipboardEmpty: true }),
    );
    for (const label of [
      "Add Tags",
      "Add to Folders",
      "Add to Multiple Folders",
      "Add to Canvas",
      "Favorite",
    ]) {
      expect(trashed).not.toContain(label);
    }
    expect(trashed).toEqual(
      expect.arrayContaining([
        "Export",
        "Restore from Trash",
        "Delete Forever",
      ]),
    );
  });

  it("keeps organization actions for live saves", () => {
    expect(
      topLevelLabels(buildSaveMenu(fileSave(), { clipboardEmpty: true })),
    ).toEqual(
      expect.arrayContaining([
        "Add Tags",
        "Add to Folders",
        "Add to Multiple Folders",
        "Add to Canvas",
        "Favorite",
      ]),
    );
  });

  it("shows Rename only for a local save", () => {
    expect(
      visibleLabels(buildSaveMenu(fileSave(), { clipboardEmpty: true })),
    ).not.toContain("Rename");
    expect(
      visibleLabels(
        buildSaveMenu(fileSave({ source: "local" }), { clipboardEmpty: true }),
      ),
    ).toContain("Rename");
  });

  it("puts All ahead of folder names under Navigate to Folder", async () => {
    bridge.use({
      query: {
        "folders.list": () => [
          {
            id: "refs",
            name: "Refs",
            parentId: null,
            color: null,
            sortOrder: 0,
            createdAt: new Date(),
          },
        ],
        "folders.memberships": () => [
          { saveId: "file-save", folderId: "refs" },
        ],
      },
    });
    await folders.refresh();
    expect(
      visibleLabels(
        sectionItems(
          buildSaveMenu(fileSave(), { clipboardEmpty: true }),
          "Navigate to Folder",
        ) ?? [],
      ),
    ).toEqual(["All", "Refs"]);
  });

  it("puts an icon on every visible top-level action", () => {
    const missing = topLevelLabels(
      buildSaveMenu(fileSave(), { clipboardEmpty: true }),
    ).filter((label) => {
      const item = buildSaveMenu(fileSave(), { clipboardEmpty: true }).find(
        (entry) => "label" in entry && entry.label === label,
      );
      return (
        item?.type !== "group" &&
        (!item ||
          !("icon" in item) ||
          item.icon === undefined ||
          item.icon === null)
      );
    });
    expect(missing).toEqual([]);
  });

  it("gives every visible searchable action an icon", () => {
    expect(
      menuLabelsWithoutIcons(
        buildSaveMenu(fileSave(), { clipboardEmpty: true }),
      ),
    ).toEqual([]);
  });
});

describe("contextMenuSaves", () => {
  it("uses the whole selection when the clicked save is already selected", () => {
    const first = fileSave({ id: "first" });
    const second = fileSave({ id: "second" });
    pool.bulkUpsert([first, second]);
    selection.set(["first", "second"]);
    expect(contextMenuSaves(first).map((save) => save.id)).toEqual([
      "first",
      "second",
    ]);
  });

  it("uses only the clicked save when it is not in the selection", () => {
    const first = fileSave({ id: "first" });
    const second = fileSave({ id: "second" });
    pool.bulkUpsert([first, second]);
    selection.set(["second"]);
    expect(contextMenuSaves(first).map((save) => save.id)).toEqual(["first"]);
  });
});

describe("buildViewerMenu", () => {
  it("hides Open Save because the save is already open", () => {
    const labels = visibleLabels(
      buildViewerMenu(fileSave(), {
        clipboardEmpty: true,
        video: null,
        fileIndex: 0,
      }),
    );
    expect(labels).not.toContain("Open Save");
    expect(labels[0]).toBe("Open in New Window");
    expect(labels).not.toContain("Pin Preview");
  });

  it("replaces Copy Image when a video frame is available", () => {
    const save = fileSave({
      mediaType: "image",
      files: [
        {
          kind: "image",
          path: "still.png",
          mimeType: "image/png",
          sha256: "abc",
          size: 1,
        },
      ],
    });
    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { value: 1920 });
    const labels = visibleLabels(
      buildViewerMenu(save, { clipboardEmpty: true, video, fileIndex: 0 }),
    );
    expect(labels).toContain("Set Current Frame as Thumbnail");
    expect(labels).toContain("Copy Current Frame");
    expect(labels).not.toContain("Copy Image");
    expect(labels).not.toContain("Open Save");
    expect(labels).toContain("Copy Options");
  });

  it("converts the WebP file selected in the viewer", () => {
    bridge.use({ query: { "conversion.start": () => conversionJob("job") } });
    const save = fileSave({
      mediaType: "image",
      files: [
        {
          kind: "image",
          path: "cover.png",
          mimeType: "image/png",
          sha256: "png",
          size: 1,
        },
        {
          kind: "image",
          path: "alternate.webp",
          mimeType: "image/webp",
          sha256: "webp",
          size: 1,
        },
      ],
    });
    const exports =
      sectionItems(
        buildViewerMenu(save, {
          clipboardEmpty: true,
          video: null,
          fileIndex: 1,
        }),
        "Export",
      ) ?? [];
    for (const label of ["Convert to PNG", "Convert to JPG"]) {
      const action = exports.find(
        (item) => "label" in item && item.label === label,
      );
      if (!action || !("onClick" in action)) {
        throw new Error(`Missing ${label}`);
      }
      action.onClick?.();
    }
    expect(window.pond.query).toHaveBeenNthCalledWith(
      1,
      "conversion.start",
      expect.objectContaining({
        fileIndex: 1,
        preset: expect.objectContaining({ format: "png" }),
      }),
    );
    expect(window.pond.query).toHaveBeenNthCalledWith(
      2,
      "conversion.start",
      expect.objectContaining({
        fileIndex: 1,
        preset: expect.objectContaining({ format: "jpeg" }),
      }),
    );
  });
});

describe("image actions on text Saves", () => {
  it.each([
    ["a Note", noteSave],
    ["a text Save", textSave],
  ])("offers no image operations for %s", (_name, make) => {
    const items = buildSaveMenu(make(), { clipboardEmpty: true });
    const exports = sectionItems(items, "Export") ?? [];
    for (const label of IMAGE_ONLY_EXPORTS) {
      expect(topLevelLabels(exports)).not.toContain(label);
    }
    expect(topLevelLabels(items)).not.toContain("Search by Image");
  });

  it("keeps a Note's Markdown file in place", () => {
    const items = buildSaveMenu(noteSave(), { clipboardEmpty: true });
    expect(topLevelLabels(items)).not.toContain("Replace File");
    expect(visibleLabels(sectionItems(items, "More") ?? [])).not.toContain(
      "Change Extension",
    );
  });

  it("still offers Export as WebP when a selection holds an image", () => {
    const context = createSaveMenuContext([noteSave(), photoSave("photo")], {
      clipboardEmpty: true,
    });
    if (!context) throw new Error("Missing context");
    expect(visibleLabels(buildExportItems(context))).toContain(
      "Export as WebP",
    );
  });

  it("offers upload-only engines when the Save has an image file", () => {
    const items = buildSaveMenu(photoSave("photo"), { clipboardEmpty: true });
    expect(visibleLabels(sectionItems(items, "Search by Image") ?? [])).toEqual(
      expect.arrayContaining(["Baidu", "Sogou"]),
    );
  });
});

function hasTitle(detail: unknown): detail is { title: string } {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "title" in detail &&
    typeof detail.title === "string"
  );
}

async function webpToastTitles(
  result: QueryResult<"saves.exportWebp">,
): Promise<Array<string>> {
  bridge.use({ query: { "saves.exportWebp": () => result } });
  const titles: Array<string> = [];
  const listen = (event: Event) => {
    if ("detail" in event && hasTitle(event.detail)) {
      titles.push(event.detail.title);
    }
  };
  window.addEventListener("pond:notification", listen);
  try {
    await exportWebp(["note-save"]);
  } finally {
    window.removeEventListener("pond:notification", listen);
  }
  return titles;
}

describe("exportWebp", () => {
  it("shows the error when nothing was exported", async () => {
    expect(
      await webpToastTitles({
        ok: false,
        error: "This Save has no image to export as WebP.",
      }),
    ).toEqual(["This Save has no image to export as WebP."]);
  });

  it("stays quiet when the folder pick is cancelled", async () => {
    expect(await webpToastTitles({ ok: false, reason: "cancelled" })).toEqual(
      [],
    );
  });

  it("names what was exported, failed and skipped", async () => {
    expect(
      await webpToastTitles({
        ok: true,
        exported: 2,
        failed: 1,
        skipped: 1,
        dir: "/exports",
      }),
    ).toEqual([
      "Exported 2 images as WebP. Couldn't export 1. Skipped 1 Save with no image.",
    ]);
  });
});
