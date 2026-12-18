import {
  IconArrowDown,
  IconArrowUp,
  IconMediaLibrary,
  IconPalette,
  IconQuickAccess,
  IconSortArrows,
} from "@pond/icons";
import type { Folder } from "@pond/schema/db";
import { messages } from "@shared/i18n";
import { createElement } from "react";
import { openExplore } from "@/features/explore";
import {
  buildFolderCanvasItems,
  buildFolderMenuItems,
  confirmRemoveFolder,
  copyFolderToLibrary,
  createCanvasFromFolderSaves,
  duplicateFolder,
  exportFolderCsv,
  exportFolderEaglePackage,
  exportFolderFiles,
  exportFolderPackage,
  exportFolderSharePage,
  shareFolder,
} from "@/features/library/components/folder-context-menu";
import type { FolderTool } from "@/features/library/components/folder-tools";
import { copyFolderLink } from "@/features/library/lib/copy-links";
import {
  folderColorMenuItems,
  folderIconMenuItems,
} from "@/features/library/lib/folder-appearance-menu";
import { folderSortMenuItems } from "@/features/library/lib/folder-sort-menu";
import { buildMoveFolderItems } from "@/features/library/lib/move-folders-menu";
import { saveFolderPresentation } from "@/features/library/state/folder-presentation";
import { openFolderTemplateDialog } from "@/features/library/state/folder-template-dialog";
import { folders } from "@/features/library/state/folders";
import { getLibraryNav } from "@/features/library/state/library-chrome";
import { openOrganizationRenameDialog } from "@/features/library/state/organization-rename-dialog";
import { setIncludeSubfolders } from "@/features/library/state/view-store";
import { errorCopy } from "@/shared/lib/error-copy";
import type { FolderIconId } from "@/shared/lib/folder-icons";
import { notify } from "@/shared/lib/toast";
import { selectLibraryNav } from "./navigation";

const t = messages("library");
const menus = messages("libraryMenus");

interface FolderRowMenuInput {
  collapsed: boolean;
  creating: boolean;
  exportIds: Array<string>;
  folder: Folder;
  folderIcon?: FolderIconId;
  folderSortKey: string;
  hasChildren: boolean;
  includeSubfolders: boolean;
  quickAccess?: boolean;
  sameLevelHasChildren: boolean;
  viewing: boolean;
  quickAccessFolderIds: Array<string>;
  onCreateFolder: (parentId?: string) => void;
  onCustomize: () => void;
  onOpenTool: (tool: FolderTool) => void;
  onStartEditing: (id: string) => void;
  onToggleAll: () => void;
  onToggleFolder: () => void;
  onToggleSameLevel: (expanded: boolean) => void;
}

async function moveQuickAccess(
  folderId: string,
  folderIds: Array<string>,
  offset: -1 | 1,
): Promise<void> {
  const current = folderIds.indexOf(folderId);
  const target = current + offset;
  if (current < 0 || target < 0 || target >= folderIds.length) return;
  const ordered = [...folderIds];
  const [moved] = ordered.splice(current, 1);
  if (!moved) return;
  ordered.splice(target, 0, moved);
  await Promise.all(
    ordered.map((id, quickAccessOrder) =>
      saveFolderPresentation(id, { quickAccessOrder }),
    ),
  );
}

export function buildQuickAccessFolderMenuItems(input: {
  folder: Folder;
  folderIds: Array<string>;
  onOpen: () => void;
}) {
  const index = input.folderIds.indexOf(input.folder.id);
  return [
    { label: t("folderOpenLabel"), onClick: input.onOpen },
    {
      label: t("folderCopyLinkLabel"),
      onClick: () => copyFolderLink(input.folder.id),
    },
    {
      label: t("quickAccessRemoveLabel"),
      onClick: () =>
        void saveFolderPresentation(input.folder.id, {
          quickAccess: false,
          quickAccessOrder: undefined,
        }),
    },
    { type: "separator" as const },
    {
      label: t("quickAccessMoveUpLabel"),
      disabled: index <= 0,
      onClick: () => void moveQuickAccess(input.folder.id, input.folderIds, -1),
    },
    {
      label: t("quickAccessMoveDownLabel"),
      disabled: index < 0 || index >= input.folderIds.length - 1,
      onClick: () => void moveQuickAccess(input.folder.id, input.folderIds, 1),
    },
  ];
}

export function buildFolderRowMenuItems(input: FolderRowMenuInput) {
  const { folder } = input;
  const items = buildFolderMenuItems({
    hasChildren: input.hasChildren,
    sameLevelHasChildren: input.sameLevelHasChildren,
    includeSubfolders: input.includeSubfolders,
    creating: input.creating,
    onNewFolder: () => input.onCreateFolder(folder.parentId ?? undefined),
    onNewSubfolder: () => input.onCreateFolder(folder.id),
    onNewSubfolderFromTemplate: () =>
      openFolderTemplateDialog({ mode: "apply", parentId: folder.id }),
    moveItems: buildMoveFolderItems([folder.id]),
    onRename: () => input.onStartEditing(folder.id),
    onBatchRename: () => openOrganizationRenameDialog("folders", folder.id),
    onAutoTag: () =>
      input.onOpenTool({ kind: "tags", id: folder.id, name: folder.name }),
    onToggleFolder: input.onToggleFolder,
    onToggleSameLevel: () => input.onToggleSameLevel(!input.collapsed),
    onToggleAll: input.onToggleAll,
    onDuplicate: () => {
      void duplicateFolder(folder)
        .then(async (id) => {
          if (input.folderIcon) {
            await saveFolderPresentation(id, { icon: input.folderIcon });
          }
          await folders.refresh();
          input.onStartEditing(id);
        })
        .catch((cause: unknown) =>
          notify({
            id: "folder-duplicate",
            title: t("folderDuplicateFailedMessage"),
            description: errorCopy(cause, t("tryAgainMessage")),
          }),
        );
    },
    onSaveAsTemplate: () =>
      openFolderTemplateDialog({
        mode: "save",
        folderId: folder.id,
        folderName: folder.name,
      }),
    onExportFiles: () => void exportFolderFiles(input.exportIds),
    onExportFilesZip: () =>
      void exportFolderFiles(input.exportIds, { zip: true }),
    onExportCsv: () => void exportFolderCsv(input.exportIds),
    onExportEaglePackage: () => void exportFolderEaglePackage(input.exportIds),
    onExportPackage: () => void exportFolderPackage(input.exportIds),
    onExportSharePage: () =>
      void exportFolderSharePage(folder.id, input.exportIds),
    onCreateShareLink: () => void shareFolder(folder, input.exportIds),
    onCopyToLibrary: () => void copyFolderToLibrary(input.exportIds),
    onCreateCanvas: () =>
      void createCanvasFromFolderSaves(folder.name, input.exportIds),
    canvasItems: buildFolderCanvasItems(input.exportIds),
    onOpenInExplore: () => openExplore(folder.id),
    onCopyLink: () => copyFolderLink(folder.id),
    onToggleSubfolders: (next) => {
      if (input.viewing) {
        setIncludeSubfolders(next);
      } else {
        void saveFolderPresentation(folder.id, {
          includeSubfolders: next,
        }).catch(() =>
          notify({
            id: "folder-subfolders",
            title: t("folderSubfoldersFailedMessage"),
          }),
        );
      }
    },
    onCustomize: input.onCustomize,
    onRemove: () => {
      window.setTimeout(
        () =>
          confirmRemoveFolder({
            id: folder.id,
            name: folder.name,
            onRemoved: async () => {
              await folders.refresh();
              const nav = getLibraryNav();
              if (nav?.kind === "folder" && nav.id === folder.id) {
                selectLibraryNav({ kind: "all" });
              }
            },
          }),
        0,
      );
    },
  });
  const customizeIndex = items.findIndex(
    (item) => "label" in item && item.label === menus("folderCustomizeLabel"),
  );
  const quickIndex = input.quickAccessFolderIds.indexOf(folder.id);
  items.splice(
    Math.max(0, customizeIndex),
    0,
    {
      type: "submenu",
      label: t("folderIconLabel"),
      icon: createElement(IconMediaLibrary),
      items: folderIconMenuItems({
        folderId: folder.id,
        icon: input.folderIcon,
        glyphs: true,
      }),
    },
    {
      type: "submenu",
      label: t("folderColorLabel"),
      icon: createElement(IconPalette),
      items: folderColorMenuItems({ folder, glyphs: true }),
    },
    {
      type: "submenu",
      label: t("folderSortByLabel"),
      icon: createElement(IconSortArrows),
      items: folderSortMenuItems({
        folderId: folder.id,
        sortKey: input.folderSortKey,
        glyphs: true,
      }),
    },
    {
      type: "checkbox",
      label: t("quickAccessLabel"),
      icon: createElement(IconQuickAccess),
      checked: input.quickAccess ?? false,
      onCheckedChange: (quickAccess) => {
        void saveFolderPresentation(folder.id, {
          quickAccess,
          quickAccessOrder: quickAccess
            ? input.quickAccessFolderIds.length
            : undefined,
        }).catch(() =>
          notify({
            id: "folder-quick-access",
            title: t("quickAccessUpdateFailedMessage"),
          }),
        );
      },
    },
    {
      label: t("quickAccessMoveUpInLabel"),
      icon: createElement(IconArrowUp),
      hidden: !input.quickAccess || quickIndex <= 0,
      onClick: () =>
        void moveQuickAccess(folder.id, input.quickAccessFolderIds, -1),
    },
    {
      label: t("quickAccessMoveDownInLabel"),
      icon: createElement(IconArrowDown),
      hidden:
        !input.quickAccess ||
        quickIndex < 0 ||
        quickIndex >= input.quickAccessFolderIds.length - 1,
      onClick: () =>
        void moveQuickAccess(folder.id, input.quickAccessFolderIds, 1),
    },
  );
  return items;
}
