import {
  IconCanvas,
  IconClipboard,
  IconFolder,
  IconFolderPlus,
  IconFolderSend,
  IconHeart,
  IconImage,
  IconPencil,
  IconPinTack,
  IconPlus,
  IconRename,
  IconSortArrows,
  IconTagPlus,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import type { ArrangeTarget } from "@shared/arrange-target";
import { messages } from "@shared/i18n";
import {
  focusPaneTitle,
  openTagPicker,
  pasteTags,
} from "@/features/saves/lib/actions";
import {
  assignSavesToFolder,
  createFolderWithSaves,
  removeSavesFromFolder,
} from "@/features/saves/lib/folder-actions";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import { pasteTagsForSelection } from "@/features/saves/lib/selection";
import { toggleFavorite } from "@/features/saves/lib/triage";
import { buildFolderTreeMenu } from "@/shared/lib/folder-tree-menu";
import { formatNumber } from "@/shared/lib/format";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { glyph } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

function buildFolderItems(
  ids: Array<string>,
  batch: boolean,
): Array<MenuItemSpec> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    for (const folder of saveLibraryBridge.foldersForSave(id)) {
      counts.set(folder.id, (counts.get(folder.id) ?? 0) + 1);
    }
  }
  return [
    ...buildFolderTreeMenu(
      saveLibraryBridge.foldersSnapshot(),
      (folder, icon) => {
        const inAll = counts.get(folder.id) === ids.length;
        return {
          type: "checkbox",
          label: folder.name,
          icon,
          checked: inAll,
          onCheckedChange: () =>
            void (inAll
              ? removeSavesFromFolder(ids, folder)
              : assignSavesToFolder(ids, folder)),
        };
      },
    ),
    { type: "separator" },
    {
      label: t("newFolderLabel"),
      icon: glyph(IconFolderPlus),
      hidden: batch,
      onClick: () => void createFolderWithSaves(ids),
    },
  ];
}

export function buildCanvasItems(ids: Array<string>): Array<MenuItemSpec> {
  return [
    ...saveLibraryBridge.canvasesSnapshot().map((canvas): MenuItemSpec => {
      const onCanvas = new Set(canvas.saveIds);
      const inAll = ids.every((id) => onCanvas.has(id));
      return {
        type: "checkbox",
        label: canvas.name,
        icon: glyph(IconCanvas),
        checked: inAll,
        disabled: inAll,
        onCheckedChange: () =>
          saveLibraryBridge.addSavesToCanvas(canvas.id, ids),
      };
    }),
    { type: "separator" },
    {
      label: t("newCanvasLabel"),
      icon: glyph(IconPlus),
      onClick: () => saveLibraryBridge.createCanvasWithSaves(ids),
    },
  ];
}

function buildAddItems(
  ids: Array<string>,
  batch: boolean,
  allTrashed: boolean,
): Array<MenuItemSpec> {
  const lastFolderId = saveLibraryBridge.lastUsedFolderId();
  const lastFolder = lastFolderId
    ? (saveLibraryBridge
        .foldersSnapshot()
        .find((folder) => folder.id === lastFolderId) ?? null)
    : null;

  return [
    {
      label: t("addTagsLabel"),
      icon: glyph(IconTagPlus),
      hidden: allTrashed,
      shortcut: shortcutGlyphs("save.add-tag"),
      onClick: () => openTagPicker(),
    },
    {
      label: lastFolder
        ? t("addToNamedFolderLabel", { folder: lastFolder.name })
        : t("addToLastUsedFolderLabel"),
      icon: glyph(IconFolderPlus),
      hidden: !lastFolder || allTrashed,
      shortcut: shortcutGlyphs("save.add-to-last-folder"),
      onClick: () => {
        if (lastFolder) void assignSavesToFolder(ids, lastFolder);
      },
    },
    {
      type: "submenu",
      label: t("addToFoldersLabel"),
      icon: glyph(IconFolder),
      hidden: allTrashed,
      items: buildFolderItems(ids, batch),
    },
    {
      label: t("addToMultipleFoldersLabel"),
      icon: glyph(IconFolderPlus),
      hidden: allTrashed,
      shortcut: shortcutGlyphs("save.assign-multiple-folders"),
      onClick: () => saveLibraryBridge.openFolderPicker(ids, "multiple"),
    },
    {
      label: t("newFolderWithSavesLabel", {
        count: ids.length,
        number: formatNumber(ids.length),
      }),
      icon: glyph(IconFolderPlus),
      hidden: !batch || allTrashed,
      onClick: () => void createFolderWithSaves(ids),
    },
    {
      type: "submenu",
      label: t("addToCanvasLabel"),
      icon: glyph(IconCanvas),
      hidden: allTrashed,
      items: buildCanvasItems(ids),
    },
    {
      label: t("addToOtherLibraryLabel"),
      icon: glyph(IconFolderSend),
      onClick: () => {
        void window.pond
          .query("saves.copyToLibrary", { ids })
          .then((result) => {
            if (result.ok) {
              notify({
                id: "library-copy",
                title: t("savesCopiedToLibraryMessage"),
                description: t("savesCopiedToLibraryDescription", {
                  copied: result.imported ?? 0,
                  skipped: result.skipped ?? 0,
                }),
              });
            } else if (result.reason !== "cancelled") {
              notify({
                id: "library-copy",
                title: result.error || t("copySavesFailedMessage"),
              });
            }
          })
          .catch(() =>
            notify({ id: "library-copy", title: t("copySavesFailedMessage") }),
          );
      },
    },
  ];
}

const MOVES: ReadonlyArray<{ label: string; target: ArrangeTarget }> = [
  { label: t("moveToStartLabel"), target: "start" },
  { label: t("moveEarlierLabel"), target: "earlier" },
  { label: t("moveLaterLabel"), target: "later" },
  { label: t("moveToEndLabel"), target: "end" },
];

/** The keyboard's way to do what dragging does in Custom Order. Pinned Saves have their own order above it. */
function buildReorderItem(context: SaveMenuContext): MenuItemSpec {
  const folderId = context.resolvedFolderId;
  const arrangeable =
    folderId !== null && saveLibraryBridge.arrangeableFolder() === folderId;
  const ids = context.ids.filter((id) => !context.resolvedPinned.includes(id));
  return {
    type: "submenu",
    label: t("reorderLabel"),
    icon: glyph(IconSortArrows),
    hidden: !arrangeable || ids.length === 0,
    items: MOVES.map(({ label, target }) => ({
      label,
      onClick: () => {
        if (folderId) void saveLibraryBridge.moveSaves(folderId, ids, target);
      },
    })),
  };
}

export interface OrganizeMenuItems {
  destinations: Array<MenuItemSpec>;
  editing: Array<MenuItemSpec>;
}

export function buildOrganizeItems(
  context: SaveMenuContext,
): OrganizeMenuItems {
  const {
    save,
    saves,
    ids,
    batch,
    clipboardEmpty,
    inFolder,
    isPinned,
    isCover,
    resolvedFolderId,
    resolvedPinned,
  } = context;

  const favorited = saves.every((item) => item.favorite === true);
  return {
    destinations: buildAddItems(ids, batch, context.allTrashed),
    editing: [
      {
        label: favorited ? t("unfavoriteLabel") : t("favoriteLabel"),
        icon: glyph(IconHeart),
        hidden: context.allTrashed,
        shortcut: shortcutGlyphs("save.favorite"),
        onClick: () => void toggleFavorite(ids),
      },
      {
        label: t("renameLabel"),
        icon: glyph(IconPencil),
        hidden: !context.canRename,
        shortcut: shortcutGlyphs("save.rename"),
        onClick: () => focusPaneTitle(),
      },
      {
        label: t("renameSavesLabel"),
        icon: glyph(IconRename),
        hidden: !batch,
        onClick: () => saveLibraryBridge.openRename(ids),
      },
      {
        label: t("pasteTagsLabel"),
        icon: glyph(IconClipboard),
        disabled: clipboardEmpty,
        shortcut: shortcutGlyphs("save.paste-tags"),
        onClick: () => {
          if (batch) void pasteTagsForSelection(ids);
          else void pasteTags(save);
        },
      },
      {
        label: isPinned ? t("unpinFromTopLabel") : t("pinToTopLabel"),
        icon: glyph(IconPinTack),
        hidden: !inFolder || batch,
        onClick: () => {
          if (!resolvedFolderId) return;
          const next = isPinned
            ? resolvedPinned.filter((id) => id !== save.id)
            : [save.id, ...resolvedPinned.filter((id) => id !== save.id)];
          void saveLibraryBridge.saveFolderPresentation(resolvedFolderId, {
            pinnedIds: [...next],
          });
        },
      },
      buildReorderItem(context),
      {
        label: isCover
          ? t("removeFolderCoverLabel")
          : t("setAsFolderCoverLabel"),
        icon: glyph(IconImage),
        hidden: !inFolder || batch,
        onClick: () => {
          if (!resolvedFolderId) return;
          void saveLibraryBridge.saveFolderPresentation(resolvedFolderId, {
            coverSaveId: isCover ? null : save.id,
          });
        },
      },
    ],
  };
}
