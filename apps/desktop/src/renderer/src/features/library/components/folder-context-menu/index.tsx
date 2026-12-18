import {
  IconBulletList,
  IconCanvas,
  IconDuplicate,
  IconFaceSmile,
  IconFileExport,
  IconFolder,
  IconFolderBolt,
  IconFolderDots,
  IconFolderImport,
  IconFolderPen,
  IconFolderPlus,
  IconFolderSend,
  IconFolderTree,
  IconFolderXmark,
  IconGridPlus,
  IconLayers,
  IconLink2,
  IconMap,
  IconRename,
} from "@pond/icons";
import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import type { ReactElement } from "react";
import {
  addFolderSavesToCanvas,
  canvases,
  createCanvasFromFolder,
} from "@/features/canvas";
import { descendantFolderIds } from "@/features/library/components/folder-sidebar/tree";
import {
  exportMenuItems,
  exportSavesEaglePackage,
  exportSavesPackage,
} from "@/features/library/lib/export-menu";
import type { ExportMenuActions } from "@/features/library/lib/export-menu";
import {
  exportSelectionCsv,
  exportSelectionFiles,
  exportSelectionSharePage,
} from "@/features/saves";
import { shareSaves } from "@/features/share-links";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { emitFeedback } from "@/shared/lib/sounds";
import { notify } from "@/shared/lib/toast";

const t = messages("libraryMenus");

export interface FolderMenuActions extends ExportMenuActions {
  hasChildren: boolean;
  sameLevelHasChildren: boolean;
  includeSubfolders: boolean;
  creating: boolean;
  onNewFolder: () => void;
  onNewSubfolder: () => void;
  onNewSubfolderFromTemplate: () => void;
  moveItems: Array<MenuItemSpec>;
  onRename: () => void;
  onBatchRename?: () => void;
  onAutoTag: () => void;
  onToggleFolder: () => void;
  onToggleSameLevel: () => void;
  onToggleAll: () => void;
  onDuplicate: () => void;
  onSaveAsTemplate: () => void;
  onCopyToLibrary: () => void;
  onCreateCanvas: () => void;
  canvasItems: Array<MenuItemSpec>;
  onOpenInExplore: () => void;
  onCopyLink?: () => void;
  onToggleSubfolders: (next: boolean) => void;
  onCustomize: () => void;
  onRemove: () => void;
}

export function buildFolderMenuItems(
  a: FolderMenuActions,
): Array<MenuItemSpec> {
  return [
    {
      label: t("newFolderLabel"),
      icon: <IconFolderPlus />,
      shortcut: shortcutGlyphs("library.new-folder"),
      disabled: a.creating,
      onClick: a.onNewFolder,
    },
    {
      label: t("folderNewSubfolderLabel"),
      icon: <IconFolder />,
      disabled: a.creating,
      onClick: a.onNewSubfolder,
    },
    {
      label: t("folderNewSubfolderFromTemplateLabel"),
      icon: <IconFolderTree />,
      disabled: a.creating,
      onClick: a.onNewSubfolderFromTemplate,
    },
    {
      type: "submenu",
      label: t("folderMoveToLabel"),
      icon: <IconFolderSend />,
      items: a.moveItems,
    },
    { type: "separator" },
    {
      label: t("folderRenameLabel"),
      icon: <IconFolderPen />,
      onClick: a.onRename,
    },
    {
      label: t("folderBatchRenameLabel"),
      icon: <IconRename />,
      onClick: a.onBatchRename,
    },
    {
      label: t("folderAutoTagLabel"),
      icon: <IconFolderBolt />,
      onClick: a.onAutoTag,
    },
    { type: "separator" },
    {
      label: t("folderToggleLabel"),
      icon: <IconBulletList />,
      disabled: !a.hasChildren,
      onClick: a.onToggleFolder,
    },
    {
      label: t("folderToggleSameLevelLabel"),
      icon: <IconFolderDots />,
      disabled: !a.sameLevelHasChildren,
      onClick: a.onToggleSameLevel,
    },
    {
      label: t("folderToggleAllLabel"),
      icon: <IconFolderTree />,
      onClick: a.onToggleAll,
    },
    { type: "separator" },
    {
      label: t("folderDuplicateLabel"),
      icon: <IconDuplicate />,
      disabled: a.creating,
      onClick: a.onDuplicate,
    },
    {
      label: t("folderSaveAsTemplateLabel"),
      icon: <IconLayers />,
      onClick: a.onSaveAsTemplate,
    },
    { type: "separator" },
    {
      label: t("folderOpenInExploreLabel"),
      icon: <IconMap />,
      keywords: "explore map wander",
      onClick: a.onOpenInExplore,
    },
    {
      label: t("folderCreateCanvasLabel"),
      icon: <IconCanvas />,
      keywords: "canvas board",
      onClick: a.onCreateCanvas,
    },
    {
      type: "submenu",
      label: t("folderAddToCanvasLabel"),
      icon: <IconGridPlus />,
      keywords: "canvas board",
      disabled: !a.canvasItems.length,
      items: a.canvasItems,
    },
    { type: "separator" },
    {
      type: "submenu",
      label: t("folderExportLabel"),
      icon: <IconFileExport />,
      items: exportMenuItems(a),
    },
    {
      label: t("folderAddToOtherLibraryLabel"),
      icon: <IconFolderImport />,
      onClick: a.onCopyToLibrary,
    },
    {
      label: t("folderCopyLinkLabel"),
      icon: <IconLink2 />,
      onClick: a.onCopyLink,
      disabled: !a.onCopyLink,
    },
    { type: "separator" },
    {
      type: "checkbox",
      label: t("folderShowSubfolderContentLabel"),
      icon: <IconFolderTree />,
      indicator: "check",
      checked: a.includeSubfolders,
      onCheckedChange: a.onToggleSubfolders,
    },
    { type: "separator" },
    {
      label: t("folderCustomizeLabel"),
      icon: <IconFaceSmile />,
      onClick: a.onCustomize,
    },
    { type: "separator" },
    {
      label: t("folderRemoveLabel"),
      icon: <IconFolderXmark />,
      variant: "destructive",
      onClick: a.onRemove,
    },
  ];
}

export async function duplicateFolder(folder: {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
}): Promise<string> {
  const copy = await window.pond.query("folders.create", {
    name: t("folderCopyName", { name: folder.name }),
    parentId: folder.parentId,
    color: folder.color,
  });
  const ids = await folderSaveIds([folder.id]);
  if (ids.length) {
    await window.pond.query("folders.addSaves", {
      folderId: copy.id,
      saveIds: ids,
    });
  }
  return copy.id;
}

export function folderIdsForExport(
  folderId: string,
  folders: ReadonlyArray<{ id: string; parentId: string | null }>,
  includeSubfolders: boolean,
): Array<string> {
  return includeSubfolders
    ? descendantFolderIds(folderId, folders)
    : [folderId];
}

async function folderSaveIds(folderIds: Array<string>): Promise<Array<string>> {
  const result = await window.pond.query("saves.queryIds", {
    query: EMPTY_QUERY,
    scope: { folderIds },
  });
  return result.ids;
}

async function withFolderSaves(
  folderIds: Array<string>,
  run: (ids: Array<string>) => Promise<void>,
): Promise<void> {
  const ids = await folderSaveIds(folderIds);
  if (!ids.length) {
    notify({
      id: "folder-saves",
      title: t("folderEmptyMessage"),
    });
    return;
  }
  await run(ids);
}

export async function exportFolderFiles(
  folderIds: Array<string>,
  options: { zip?: boolean } = {},
): Promise<void> {
  await withFolderSaves(folderIds, async (ids) => {
    const result = await exportSelectionFiles(ids, {
      ...options,
      fromFolders: true,
    });
    if (!result.ok) notify({ id: "folder-export", title: result.message });
  });
}

/** The page takes the Folder's name; `folderIds` also holds its subfolders when the Folder shows them. */
export async function exportFolderSharePage(
  folderId: string,
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, async (ids) => {
    await exportSelectionSharePage(ids, { folderId });
  });
}

/** Publishes the Folder as a Share Link, or republishes the one it already has. */
export async function shareFolder(
  folder: { id: string; name: string },
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, (ids) =>
    shareSaves(ids, {
      folderId: folder.id,
      subject: { kind: "folder", name: folder.name },
    }),
  );
}

export async function exportFolderCsv(folderIds: Array<string>): Promise<void> {
  await withFolderSaves(folderIds, async (ids) => {
    const result = await exportSelectionCsv(ids);
    if (!result.ok) notify({ id: "folder-export", title: result.message });
  });
}

export async function exportFolderPackage(
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, exportSavesPackage);
}

export async function exportFolderEaglePackage(
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, exportSavesEaglePackage);
}

export async function createCanvasFromFolderSaves(
  name: string,
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, (ids) => createCanvasFromFolder(name, ids));
}

export function buildFolderCanvasItems(
  folderIds: Array<string>,
): Array<MenuItemSpec> {
  return canvases.snapshot().map((canvas) => ({
    label: canvas.name,
    icon: <IconCanvas />,
    onClick: () =>
      void withFolderSaves(folderIds, (ids) =>
        addFolderSavesToCanvas(canvas.id, ids),
      ),
  }));
}

export async function copyFolderToLibrary(
  folderIds: Array<string>,
): Promise<void> {
  await withFolderSaves(folderIds, async (ids) => {
    try {
      const result = await window.pond.query("saves.copyToLibrary", { ids });
      if (result.ok) {
        notify({
          id: "folder-copy",
          title: t("folderCopiedMessage"),
          description: t("folderCopiedDescription", {
            copied: result.imported ?? 0,
            skipped: result.skipped ?? 0,
          }),
        });
      } else if (result.reason !== "cancelled") {
        notify({
          id: "folder-copy",
          title: result.error || t("folderCopyFailedMessage"),
        });
      }
    } catch {
      notify({ id: "folder-copy", title: t("folderCopyFailedMessage") });
    }
  });
}

export function confirmRemoveFolder(input: {
  id: string;
  name: string;
  onRemoved: () => void | Promise<void>;
}): void {
  Dialog.confirm({
    title: t("folderRemoveTitle", { name: input.name }),
    description: t("folderRemoveDescription"),
    confirmLabel: t("folderRemoveConfirmLabel"),
    confirmVariant: "destructive",
    checkbox: {
      label: t("folderRemoveTrashOption"),
    },
    onConfirm: async ({ checked }) => {
      await window.pond.query("folders.delete", {
        id: input.id,
        trashContainedSaves: checked,
      });
      emitFeedback("folderDeletion");
      await input.onRemoved();
    },
  });
}

interface FolderContextMenuProps {
  buildItems: () => Array<MenuItemSpec>;
  children: ReactElement;
}

export function FolderContextMenu({
  buildItems,
  children,
}: FolderContextMenuProps) {
  return (
    <SpecContextMenu
      search
      searchLabel={t("folderSearchHint")}
      minWidth="280px"
      buildItems={buildItems}
    >
      {children}
    </SpecContextMenu>
  );
}
