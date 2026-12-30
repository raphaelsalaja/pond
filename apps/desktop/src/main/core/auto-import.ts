import { shell } from "electron";
import log from "electron-log/main.js";
import { libraryScope } from "../database/guest";
import { libraryRoot } from "../paths";
import { claimLoggedImports } from "./auto-import-owners";
import { createAutoImport } from "./auto-import-runtime";
import { emitFeedback } from "./feedback";
import { createManualSave } from "./manual-import";
import { inShownLibrary, libraryStillOpen } from "./open-library";
import { getPrefs, setPrefs } from "./prefs";
import { remoteFolderClient } from "./remote-folders";
import { adoptWatchedFolders } from "./watched-folder-owners";

const autoImport = createAutoImport({
  libraryRoot,
  scope: libraryScope,
  stillOpen: libraryStillOpen,
  async readFolders() {
    return (await getPrefs()).autoImport.folders;
  },
  async writeFolders(folders) {
    await setPrefs({ autoImport: { folders: [...folders] } });
  },
  ingest: (input) =>
    createManualSave({
      filePaths: [input.path],
      sourceId: input.sourceId,
      accountId: input.folderId,
      importedFrom: "watched-folder",
      inboxChannel: "watches",
    }),
  trash: (path) => shell.trashItem(path),
  imported: () => emitFeedback("autoImport"),
  remoteClient: remoteFolderClient,
});

/** Asked for at launch and after a Library opens, from outside it: the watching is for the Library shown then. */
export function startAutoImport(): Promise<void> {
  return inShownLibrary(async () => {
    try {
      await adoptWatchedFolders();
    } catch (error) {
      log.warn(
        "[pond auto-import] folders without a Library not sorted",
        error,
      );
    }
    await autoImport.start();
    try {
      await claimLoggedImports((await autoImport.status()).folders);
    } catch (error) {
      log.warn("[pond auto-import] owning earlier imports failed", error);
    }
  });
}

export const stopAutoImport = autoImport.stop;
export const autoImportStatus = autoImport.status;
export const editWatchedFolders = autoImport.edit;
