import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { bulkMutation } from "@/features/saves/lib/mutate";
import { openSave, openSaveId } from "@/features/saves/lib/save-nav";
import { dropDepartedSaves, selectOnlySave } from "@/features/saves/lib/select";
import { pool } from "@/features/saves/state/pool";
import { resultNavigation } from "@/features/saves/state/result-navigation";
import {
  primarySelectionStore,
  selection,
} from "@/features/saves/state/selection";
import { libraryViewContext } from "@/features/saves/state/view-context";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatPlural } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";
import { notifyUndoable } from "@/shared/lib/undo-toast";

function savesLabel(count: number): string {
  return formatPlural(count, { one: "Save", other: "Saves" });
}

function trashTitle(count: number): string {
  if (count === 1) return "Moved to Trash";
  return `Moved ${savesLabel(count)} to Trash`;
}

function restoredTitle(count: number): string {
  if (count === 1) return "Restored from Trash";
  return `Restored ${savesLabel(count)}`;
}

/** Favorites every target unless all of them already are, matching how mixed toggles resolve elsewhere. */
/** A large selection reaches past the loaded Saves, so the Library answers for the rest. */
async function nextFavorite(ids: ReadonlyArray<string>): Promise<boolean> {
  const unloaded: Array<string> = [];
  for (const id of ids) {
    const save = pool.get(id);
    if (!save) unloaded.push(id);
    else if (save.favorite !== true) return true;
  }
  if (unloaded.length === 0) return false;
  const rest = await window.pond.query("saves.selectionSummary", {
    ids: unloaded,
  });
  return !rest.favorite;
}

export async function toggleFavorite(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (!ids.length) {
    return;
  }
  try {
    const favorite = await nextFavorite(ids);
    const { changed, undoId } = await bulkMutation(ids, {
      kind: "favorite",
      favorite,
    });
    if (!changed) return;
    const subject = changed === 1 ? "" : ` ${savesLabel(changed)}`;
    notifyUndoable({
      id: "favorite",
      title: favorite ? `Favorited${subject}` : `Unfavorited${subject}`,
      undoneTitle: favorite ? "Favorite undone" : "Unfavorite undone",
      subject: "favorite change",
      step: undoId,
    });
  } catch (error) {
    notify({
      id: "favorite-error",
      title: "Couldn't update the favorite",
      description: errorCopy(error, "Try again."),
    });
  }
}

/** A trashed Save stays in the results until they reload. Until then it is on its way out, not a Save to restore. */
export function isLeavingForTrash(id: string): boolean {
  return (
    Boolean(pool.get(id)?.deletedAt) &&
    libraryViewContext.mode() !== "trash" &&
    resultNavigation.indexOf(id) >= 0
  );
}

/**
 * Trash stays recoverable, so it runs without a confirmation and offers a scoped Undo instead.
 * Resolves to false when the move failed and the Saves are back.
 */
export async function moveSavesToTrash(
  ids: ReadonlyArray<string>,
): Promise<boolean> {
  const targets = ids.filter((id) => !pool.get(id)?.deletedAt);
  if (!targets.length) return true;
  try {
    const { changed, undoId } = await bulkMutation(targets, { kind: "trash" });
    if (!changed) return true;
    notifyUndoable({
      id: "trash",
      title: trashTitle(changed),
      undoneTitle: restoredTitle(changed),
      subject: "move to Trash",
      step: undoId,
    });
    return true;
  } catch (error) {
    notify({
      id: "trash-error",
      title: "Couldn't move to Trash",
      description: errorCopy(error, "Try again."),
    });
    return false;
  }
}

/** Keeps the cursor, which an open preview needs to move on to the next Save once the results reload. */
export async function moveSelectionToTrash(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (!(await moveSavesToTrash(ids))) return;
  const moved = new Set(ids);
  /**
   * Quick Preview moves on to the rest of the group when the results reload, so a second press never reaches the next Save.
   * A Save past the loaded results has no reload to wait for.
   */
  if (selection.getGroup().some((id) => moved.has(id))) {
    if (!ids.some(isLeavingForTrash)) dropDepartedSaves(moved);
    return;
  }
  selection.set(selection.snapshot().filter((id) => !moved.has(id)));
}

/** Shows `next` in the same surface: the preview when one is open, otherwise the results grid. */
export async function showResult(
  next: string,
  from: string | null,
): Promise<void> {
  await ensureSaves([next]);
  if (primarySelectionStore.state.id !== from) return;
  const detail = openSaveId() !== null;
  selectOnlySave(next);
  if (detail) openSave(next);
  else await resultNavigation.reveal(next);
}

/** Moves to a neighbor without touching the Save, so folders, tags, notes, rating and favorite stay as they were. */
export async function skipSave(delta: 1 | -1): Promise<void> {
  const current = primarySelectionStore.state.id;
  if (!current) return;
  const next = await resultNavigation.next(current, delta);
  if (primarySelectionStore.state.id !== current) return;
  if (!next) {
    notify({
      id: "skip-end",
      title: delta > 0 ? "No more Saves" : "No earlier Saves",
    });
    return;
  }
  await showResult(next, current);
}
