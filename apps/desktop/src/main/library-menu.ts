import { messages } from "../shared/i18n";

const t = messages("appMenu");

/** Read when the menu is built, so it follows the interface language. */
export function libraryMenuLabels(isMac: boolean) {
  return [
    t("libraryNewLabel"),
    t("libraryOpenLabel"),
    t("libraryConnectToServerLabel"),
    isMac
      ? t("libraryRevealInFinderLabel")
      : t("libraryRevealInFileExplorerLabel"),
    t("libraryMoveLabel"),
    t("libraryRescanLabel"),
    t("libraryReloadLabel"),
    t("libraryVerifyIntegrityLabel"),
    t("libraryBackupLabel"),
    t("libraryRestoreLabel"),
    t("libraryMergeLabel"),
    t("libraryEmptyTrashLabel"),
    t("libraryRestoreAllFromTrashLabel"),
  ] as const;
}
