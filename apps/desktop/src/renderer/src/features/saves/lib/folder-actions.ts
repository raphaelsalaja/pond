import { applyInboxChange } from "@pond/schema/inbox";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import type { SaveFolderReference } from "@/features/saves/lib/library-bridge";
import { pool } from "@/features/saves/state/pool";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatPlural } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";
import { notifyUndoable } from "@/shared/lib/undo-toast";

function saveCount(count: number): string {
  return formatPlural(count, { one: "Save", other: "Saves" });
}

export interface FolderMembershipChange {
  kind: "add" | "remove";
  saveCount: number;
  folders: ReadonlyArray<Pick<SaveFolderReference, "name">>;
}

function folderChangeTitle(change: FolderMembershipChange): string {
  const [only] = change.folders;
  const target =
    change.folders.length === 1 && only
      ? `"${only.name}"`
      : formatPlural(change.folders.length, {
          one: "Folder",
          other: "Folders",
        });
  const subject =
    change.saveCount === 1 ? "" : ` ${saveCount(change.saveCount)}`;
  return change.kind === "add"
    ? `Added${subject} to ${target}`
    : `Removed${subject} from ${target}`;
}

export function notifyUndoableFolderChange(
  id: string,
  title: string,
  undoId: string | null,
  undoneTitle = "Folder change undone",
  onUndo?: () => void,
): void {
  notifyUndoable({
    id,
    title,
    undoneTitle,
    subject: "folder change",
    step: undoId,
    onChange: () => saveLibraryBridge.refreshFolders(),
    onUndo,
  });
}

export function notifyFolderMembershipChange(
  change: FolderMembershipChange,
  undoId: string | null,
  onUndo?: () => void,
): void {
  notifyUndoableFolderChange(
    "folder-membership",
    folderChangeTitle(change),
    undoId,
    change.kind === "add" ? "Assignment undone" : "Removal undone",
    onUndo,
  );
}

/** Applies one immediate folder delta to the Saves and confirms it with a scoped Undo. */
export async function changeSaveFolders(input: {
  saveIds: ReadonlyArray<string>;
  add: ReadonlyArray<SaveFolderReference>;
  remove: ReadonlyArray<SaveFolderReference>;
}): Promise<void> {
  if (input.saveIds.length === 0) return;
  const addIds = input.add.map((folder) => folder.id);
  const result = await window.pond.query("folders.assign", {
    saveIds: [...input.saveIds],
    addIds,
    removeIds: input.remove.map((folder) => folder.id),
  });
  if (addIds.length) saveLibraryBridge.rememberFolderDestinations(addIds);
  await saveLibraryBridge.refreshFolders();
  const adding = input.add.length > 0;
  notifyFolderMembershipChange(
    {
      kind: adding ? "add" : "remove",
      saveCount: input.saveIds.length,
      folders: adding ? input.add : input.remove,
    },
    result.ok ? result.undoId : null,
  );
}

export async function assignSavesToFolder(
  ids: ReadonlyArray<string>,
  folder: SaveFolderReference,
  onUndo?: () => void,
): Promise<boolean> {
  if (ids.length === 0) return false;
  try {
    const result = await window.pond.query("folders.addSaves", {
      folderId: folder.id,
      saveIds: [...ids],
    });
    saveLibraryBridge.rememberFolderDestinations([folder.id]);
    await saveLibraryBridge.refreshFolders();
    notifyFolderMembershipChange(
      { kind: "add", saveCount: ids.length, folders: [folder] },
      result.ok ? result.undoId : null,
      onUndo,
    );
    return true;
  } catch (error) {
    notify({
      id: "add-saves-to-folder",
      title: `Couldn't add ${ids.length === 1 ? "Save" : "Saves"} to folder`,
      description: errorCopy(error, "Try again."),
    });
    return false;
  }
}

/** Files Saves under review into folders and marks them processed, with one Undo for both. */
export async function fileFromInbox(
  ids: ReadonlyArray<string>,
  folders: ReadonlyArray<SaveFolderReference>,
  onUndo?: () => void,
): Promise<boolean> {
  if (ids.length === 0 || folders.length === 0) return false;
  const before = ids.flatMap((id) => {
    const save = pool.get(id);
    return save ? [save] : [];
  });
  pool.bulkUpsert(
    before.flatMap((save) => {
      const next = applyInboxChange(
        { kind: "inbox", state: "processed" },
        {
          inboxState: save.inboxState ?? null,
          inboxUntil: save.inboxUntil ?? null,
        },
      );
      return next ? [{ ...save, ...next }] : [];
    }),
  );
  const folderIds = folders.map((folder) => folder.id);
  try {
    const result = await window.pond.query("folders.fileFromInbox", {
      saveIds: [...ids],
      folderIds,
    });
    saveLibraryBridge.rememberFolderDestinations(folderIds);
    await saveLibraryBridge.refreshFolders();
    notifyFolderMembershipChange(
      { kind: "add", saveCount: ids.length, folders },
      result.ok ? result.undoId : null,
      onUndo,
    );
    return true;
  } catch (error) {
    pool.bulkUpsert(before.filter((save) => pool.get(save.id) !== save));
    notify({
      id: "add-saves-to-folder",
      title: `Couldn't add ${ids.length === 1 ? "Save" : "Saves"} to folder`,
      description: errorCopy(error, "Try again."),
    });
    return false;
  }
}

/** True when a folder anywhere in the tree already has the typed name, ignoring case, so Create would only make a duplicate. */
export function hasFolderNamed(
  folders: ReadonlyArray<Pick<SaveFolderReference, "name">>,
  name: string,
): boolean {
  const wanted = name.trim().toLowerCase();
  return folders.some((folder) => folder.name.toLowerCase() === wanted);
}

/** Creates a top-level folder holding the Saves in one step, so one Undo removes both. Without a name it starts as Untitled, ready to rename. */
export async function createFolderWithSaves(
  ids: ReadonlyArray<string>,
  name?: string,
): Promise<void> {
  try {
    const folder = await window.pond.query("folders.createWithSaves", {
      name: name?.trim() || "Untitled",
      parentId: null,
      saveIds: [...ids],
    });
    saveLibraryBridge.rememberFolderDestinations([folder.id]);
    await saveLibraryBridge.refreshFolders();
    if (!name) saveLibraryBridge.startEditingFolder(folder.id);
    notifyUndoableFolderChange(
      "create-folder-with-saves",
      `Created "${folder.name}" with ${formatPlural(ids.length, { one: "save", other: "saves" })}`,
      folder.undoId,
      "Folder creation undone",
    );
  } catch (error) {
    notify({
      id: "create-folder-with-saves",
      title: "Couldn't create folder",
      description: errorCopy(error, "Try again."),
    });
  }
}

export async function removeSavesFromFolder(
  ids: ReadonlyArray<string>,
  folder: SaveFolderReference,
): Promise<void> {
  if (ids.length === 0) return;
  try {
    await changeSaveFolders({ saveIds: ids, add: [], remove: [folder] });
  } catch (error) {
    notify({
      id: "remove-saves-from-folder",
      title: `Couldn't remove ${ids.length === 1 ? "Save" : "Saves"} from folder`,
      description: errorCopy(error, "Try again."),
    });
  }
}

export async function addSavesToLastUsedFolder(
  ids: ReadonlyArray<string>,
): Promise<void> {
  const folderId = saveLibraryBridge.lastUsedFolderId();
  const folder = folderId
    ? saveLibraryBridge
        .foldersSnapshot()
        .find((candidate) => candidate.id === folderId)
    : undefined;
  if (!folder) {
    notify({ id: "last-used-folder", title: "No recently used folder" });
    return;
  }
  await assignSavesToFolder(ids, folder);
}
