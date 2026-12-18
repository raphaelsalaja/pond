import { messages } from "../shared/i18n";

const t = messages("appMenu");

/** Each list is read when a menu is built, so it follows the interface language. */
export function fileMenuNewLabels() {
  return [
    t("fileNewFolderLabel"),
    t("fileNewSmartFolderLabel"),
    t("fileNewSmartFolderGroupLabel"),
    t("fileNewWatchedFolderLabel"),
    t("fileNewNoteLabel"),
  ] as const;
}

export function fileMenuImportLabels() {
  return [
    t("fileImportFilesLabel"),
    t("fileImportFoldersLabel"),
    t("fileImportLinksLabel"),
    t("fileImportEagleLibraryLabel"),
    t("fileImportPondPackageLabel"),
  ] as const;
}

export function fileMenuAutoImportLabels() {
  return [t("fileAutoImportWatchedFolderLabel")] as const;
}

export function fileMenuDuplicatesLabels() {
  return [
    t("libraryDuplicatesScanAllLabel"),
    t("libraryDuplicatesCurrentListLabel"),
    t("libraryDuplicatesSelectedLabel"),
  ] as const;
}

export function fileMenuExportLabels() {
  return [
    t("fileExportFilesLabel"),
    t("fileExportConvertedFilesLabel"),
    t("fileExportEaglePackageLabel"),
    t("fileExportPondPackageLabel"),
    t("fileExportCsvLabel"),
  ] as const;
}
