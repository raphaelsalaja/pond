import { EMPTY_QUERY } from "@pond/schema/filters/types";
import type { ArrangeTarget } from "@shared/arrange-target";
import { appendedPositions, hasCustomOrder } from "@shared/custom-order";
import { dequal } from "dequal/lite";
import { descendantFolderIds } from "@/features/saves";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import { loadPrefs } from "@/shared/state/prefs";
import {
  saveFolderPresentation,
  sharedViewSettings,
} from "./folder-presentation";
import type {
  FolderPresentation,
  FolderViewSettings,
} from "./folder-presentation";
import { folders } from "./folders";
import { getLibraryNav, useLibraryNav } from "./library-chrome";
import {
  clearUrlSort,
  currentSort,
  getViewState,
  hasActiveSearch,
  setSort,
  useHasActiveSearch,
  useSortKey,
} from "./view-store";

const isOpen = (id: string) => getViewState().presentationFolderId === id;

/** The settings a Folder's grid shows, which for the open one include a sort taken from its link. */
function shownSettings(
  id: string,
  stored: FolderPresentation | undefined,
): FolderViewSettings {
  if (!isOpen(id)) return stored ?? sharedViewSettings();
  const state = getViewState();
  const { key: sortKey, dir: sortDir } = currentSort(state);
  return { ...state, sortKey, sortDir };
}

/** A Folder keeps its order while another sort is on. One that was never arranged starts from what it shows now. */
async function startCustomOrder(
  id: string,
): Promise<Partial<FolderPresentation>> {
  const stored = (await loadPrefs()).folderViews[id];
  if (hasCustomOrder(stored)) return { sortKey: "manual" };
  const shown = shownSettings(id, stored);
  const { ids } = await window.pond.query("saves.queryIds", {
    query: EMPTY_QUERY,
    sortKey: shown.sortKey,
    sortDir: shown.sortDir,
    randomSeed: shown.randomSeed,
    scope: {
      folderIds: shown.includeSubfolders
        ? [...descendantFolderIds(id, folders.snapshot())]
        : [id],
    },
  });
  return { sortKey: "manual", positions: appendedPositions({}, ids) };
}

/** Sorts one Folder, whether or not it is open. Custom Order leaves the direction alone for the next sort. */
export async function sortFolder(id: string, sortKey: string): Promise<void> {
  if (isOpen(id) && sortKey !== "manual") {
    setSort({ key: sortKey, dir: currentSort().dir });
    return;
  }
  const before = currentSort();
  try {
    const patch =
      sortKey === "manual" ? await startCustomOrder(id) : { sortKey };
    /** Another sort picked while the order loaded is the later choice. */
    if (isOpen(id) && !dequal(before, currentSort())) return;
    await saveFolderPresentation(id, patch);
    if (isOpen(id)) clearUrlSort();
  } catch {
    notify({
      id: "folder-view-save",
      title: "Couldn't save folder view settings",
    });
  }
}

/** The open Folder while its grid lists everything in Custom Order, which is when its Saves can be moved. */
export function arrangeableFolder(): string | null {
  const nav = getLibraryNav();
  return nav?.kind === "folder" &&
    currentSort().key === "manual" &&
    !hasActiveSearch()
    ? nav.id
    : null;
}

export function useArrangeableFolder(): string | null {
  const nav = useLibraryNav();
  const sortKey = useSortKey();
  const searching = useHasActiveSearch();
  return nav?.kind === "folder" && sortKey === "manual" && !searching
    ? nav.id
    : null;
}

export async function moveSaves(
  folderId: string,
  saveIds: ReadonlyArray<string>,
  target: ArrangeTarget,
): Promise<void> {
  const failed = "Couldn't move saves";
  try {
    const result = await window.pond.query("folders.arrangeSaves", {
      folderId,
      saveIds: [...saveIds],
      target,
    });
    if (!result.ok) {
      notify({
        id: "arrange-saves",
        title: failed,
        description: result.error,
      });
    }
  } catch (error) {
    notify({
      id: "arrange-saves",
      title: failed,
      description: errorCopy(error, "Try again."),
    });
  }
}
