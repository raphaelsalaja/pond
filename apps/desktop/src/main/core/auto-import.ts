import { shell } from "electron";
import { libraryRoot } from "../paths";
import { createAutoImport } from "./auto-import-runtime";
import { emitFeedback } from "./feedback";
import { createManualSave } from "./manual-import";
import { getPrefs, setPrefs } from "./prefs";

const autoImport = createAutoImport({
  libraryRoot,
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
      importedFrom: "watched-folder",
      inboxChannel: "watches",
    }),
  trash: (path) => shell.trashItem(path),
  imported: () => emitFeedback("autoImport"),
});

export const startAutoImport = autoImport.start;
export const stopAutoImport = autoImport.stop;
export const autoImportStatus = autoImport.status;
export const editWatchedFolders = autoImport.edit;
