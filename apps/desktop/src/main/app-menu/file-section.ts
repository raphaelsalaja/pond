import { messages } from "../../shared/i18n";
import {
  fileMenuExportLabels,
  fileMenuImportLabels,
  fileMenuNewLabels,
} from "../file-menu";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

/** Electron's quit role says Exit on Windows and Quit on Linux. */
function quitLabel(): string {
  return process.platform === "win32"
    ? t("fileExitWindowsLabel")
    : t("fileQuitLinuxLabel");
}

export function buildFileSection(context: AppMenuContext): AppMenuItem {
  const { accelerator, sendMenuAction } = context;
  const newLabels = fileMenuNewLabels();
  const importLabels = fileMenuImportLabels();
  const exportLabels = fileMenuExportLabels();

  return {
    label: t("fileMenuLabel"),
    submenu: [
      {
        label: t("fileNewLabel"),
        submenu: [
          {
            label: newLabels[0],
            accelerator: accelerator("library.new-folder"),
            registerAccelerator: false,
            click: sendMenuAction("library.new-folder"),
          },
          {
            label: newLabels[1],
            click: sendMenuAction("library.new-smart-folder"),
          },
          {
            label: newLabels[2],
            click: sendMenuAction("library.new-smart-folder-group"),
          },
          {
            label: newLabels[3],
            click: sendMenuAction("library.auto-import-folder"),
          },
          { type: "separator" },
          {
            label: newLabels[4],
            accelerator: accelerator("library.new-note"),
            registerAccelerator: false,
            click: sendMenuAction("library.new-note"),
          },
          { type: "separator" },
          {
            label: t("fileNewTagLabel"),
            accelerator: accelerator("library.new-tag"),
            registerAccelerator: false,
            click: sendMenuAction("library.new-tag"),
          },
          {
            label: t("fileNewTagGroupLabel"),
            accelerator: accelerator("library.new-tag-group"),
            registerAccelerator: false,
            click: sendMenuAction("library.new-tag-group"),
          },
        ],
      },
      {
        label: t("fileOpenLibraryInNewWindowLabel"),
        click: context.openLibraryInNewWindow,
      },
      {
        label: t("fileImportLabel"),
        submenu: [
          {
            label: importLabels[0],
            accelerator: accelerator("library.import-files"),
            registerAccelerator: false,
            click: sendMenuAction("library.import-files"),
          },
          {
            label: importLabels[1],
            accelerator: accelerator("library.import-folders"),
            registerAccelerator: false,
            click: sendMenuAction("library.import-folders"),
          },
          {
            label: importLabels[2],
            accelerator: accelerator("library.import-links"),
            registerAccelerator: false,
            click: sendMenuAction("library.import-links"),
          },
          {
            label: t("fileDownloadMediaLabel"),
            accelerator: accelerator("library.download"),
            registerAccelerator: false,
            click: sendMenuAction("library.download"),
          },
          {
            label: t("fileImportClipboardLabel"),
            click: sendMenuAction("library.import-clipboard"),
          },
          { type: "separator" },
          {
            label: t("fileImportBookmarksLabel"),
            click: sendMenuAction("library.import-bookmarks"),
          },
          {
            label: t("fileImportMymindLabel"),
            click: sendMenuAction("library.import-mymind"),
          },
          {
            label: t("fileImportZoteroLabel"),
            click: sendMenuAction("library.import-zotero"),
          },
          {
            label: t("fileImportDataExportLabel"),
            click: sendMenuAction("library.import-data-export"),
          },
          {
            label: t("fileImportPageAssetsLabel"),
            click: sendMenuAction("library.import-page-assets"),
          },
          { type: "separator" },
          {
            label: importLabels[3],
            click: sendMenuAction("library.import-eagle"),
          },
          {
            label: importLabels[4],
            click: sendMenuAction("library.import-package"),
          },
        ],
      },
      {
        label: t("fileExportLabel"),
        submenu: [
          {
            label: exportLabels[0],
            accelerator: accelerator("save.export"),
            registerAccelerator: false,
            click: sendMenuAction("save.export-files"),
          },
          {
            label: exportLabels[1],
            click: sendMenuAction("save.export-converted"),
          },
          { type: "separator" },
          {
            label: exportLabels[2],
            click: sendMenuAction("save.export-eagle-package"),
          },
          {
            label: exportLabels[3],
            click: sendMenuAction("save.export-pond-package"),
          },
          {
            label: exportLabels[4],
            click: sendMenuAction("save.export-csv"),
          },
        ],
      },
      { type: "separator" },
      {
        label: t("fileOpenWithDefaultAppLabel"),
        accelerator: accelerator("save.open"),
        registerAccelerator: false,
        click: sendMenuAction("save.open-with-default"),
      },
      {
        label: t("fileOpenOriginalLabel"),
        accelerator: accelerator("save.open-url"),
        registerAccelerator: false,
        click: sendMenuAction("save.open-original"),
      },
      {
        label: context.isMac
          ? t("fileRevealInFinderLabel")
          : t("fileRevealInFileExplorerLabel"),
        accelerator: accelerator("save.reveal"),
        registerAccelerator: false,
        click: sendMenuAction("save.reveal"),
      },
      { type: "separator" },
      {
        label: t("fileRenameLabel"),
        accelerator: accelerator("save.rename"),
        registerAccelerator: false,
        click: sendMenuAction("save.rename"),
      },
      {
        label: t("fileRefreshFromSourceLabel"),
        accelerator: accelerator("save.refresh"),
        registerAccelerator: false,
        click: sendMenuAction("save.refresh"),
      },
      { type: "separator" },
      {
        label: t("fileMoveToTrashLabel"),
        accelerator: accelerator("save.trash"),
        registerAccelerator: false,
        click: sendMenuAction("save.trash"),
      },
      {
        label: t("fileRestoreFromTrashLabel"),
        click: sendMenuAction("save.untrash"),
      },
      {
        label: t("fileDeleteForeverLabel"),
        accelerator: accelerator("save.delete-forever"),
        registerAccelerator: false,
        click: sendMenuAction("save.delete-forever"),
      },
      { type: "separator" },
      context.isMac
        ? {
            role: "close",
            label: t("fileCloseWindowLabel"),
            accelerator: accelerator("app.close-window"),
          }
        : { role: "quit", label: quitLabel() },
    ],
  };
}
