import type { Folder } from "@pond/schema/db";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import { buildMoveFolderItems } from "@/features/library/lib/move-folders-menu";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import { saveFolderPresentation } from "../../../state/folder-presentation";
import { folders } from "../../../state/folders";
import { openOrganizationRenameDialog } from "../../../state/organization-rename-dialog";
import {
  exportFolderCsv,
  exportFolderFiles,
  folderIdsForExport,
} from "../../folder-context-menu";
import type { FolderTool } from "../../folder-tools";

const t = messages("library");

interface FolderTreeActionsOptions {
  folderRows: Array<Folder>;
  includeSubfolders: boolean;
  onCreateStart: () => void;
}

export function useFolderTreeActions({
  folderRows,
  includeSubfolders,
  onCreateStart,
}: FolderTreeActionsOptions) {
  const [folderTool, setFolderTool] = useState<FolderTool | null>(null);
  const [customizingFolderId, setCustomizingFolderId] = useState<string | null>(
    null,
  );
  const [creatingFolder, setCreatingFolder] = useState(false);

  async function createFolder(parentId?: string): Promise<void> {
    if (creatingFolder) return;
    setCreatingFolder(true);
    onCreateStart();
    try {
      const folder = await window.pond.query("folders.create", {
        name: t("folderUntitledName"),
        parentId,
      });
      await folders.refresh();
      folders.startEditing(folder.id);
    } catch (error) {
      notify({
        id: "create-folder",
        title: t("folderCreateFailedMessage"),
        description: errorCopy(error, t("tryAgainMessage")),
      });
    } finally {
      setCreatingFolder(false);
    }
  }

  function exportIdsFor(selected: Array<string>): Array<string> {
    return [
      ...new Set(
        selected.flatMap((id) =>
          folderIdsForExport(id, folderRows, includeSubfolders),
        ),
      ),
    ];
  }

  function selectionItems(selected: Array<string>): Array<MenuItemSpec> {
    return [
      {
        type: "submenu",
        label: t("folderMoveFoldersToLabel", { count: selected.length }),
        items: buildMoveFolderItems(selected),
      },
      {
        label: t("folderBatchRenameLabel"),
        onClick: () => openOrganizationRenameDialog("folders", selected),
      },
      {
        label: t("folderAddToQuickAccessLabel"),
        onClick: () =>
          void Promise.all(
            selected.map((id) =>
              saveFolderPresentation(id, {
                quickAccess: true,
              }),
            ),
          ),
      },
      {
        label: t("folderRemoveFoldersLabel"),
        variant: "destructive",
        onClick: () =>
          Dialog.confirm({
            title: t("folderRemoveFoldersTitle", { count: selected.length }),
            description: t("folderRemoveFoldersDescription"),
            confirmLabel: t("folderRemoveConfirmLabel"),
            confirmVariant: "destructive",
            onConfirm: async () => {
              const roots = selected.filter(
                (id) =>
                  !selected.some(
                    (other) =>
                      other !== id &&
                      folderIdsForExport(other, folderRows, true).includes(id),
                  ),
              );
              for (const id of roots) {
                await window.pond.query("folders.delete", {
                  id,
                  trashContainedSaves: false,
                });
              }
              await folders.refresh();
            },
          }),
      },
      {
        label: t("folderExportFilesLabel"),
        onClick: () => void exportFolderFiles(exportIdsFor(selected)),
      },
      {
        label: t("folderExportCsvLabel"),
        onClick: () => void exportFolderCsv(exportIdsFor(selected)),
      },
    ];
  }

  return {
    folderTool,
    setFolderTool,
    customizingFolderId,
    setCustomizingFolderId,
    creatingFolder,
    createFolder,
    selectionItems,
  };
}
