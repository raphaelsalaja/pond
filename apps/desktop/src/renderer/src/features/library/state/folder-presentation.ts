import type { Prefs } from "@pond/schema";
import { isLayoutValue, readViewPref } from "@/features/library/lib/view-prefs";
import {
  clampZoom,
  ZOOM_DEFAULT,
  ZOOM_STORAGE_KEY,
} from "@/features/library/lib/zoom";
import { loadPrefs, savePrefsSection } from "@/shared/state/prefs";

export type FolderPresentation = Prefs["folderViews"][string];

/** The fields the open view shows, as opposed to a folder's icon, pins, or cover. */
export type FolderViewSettings = Pick<
  FolderPresentation,
  "layout" | "sortKey" | "sortDir" | "zoom" | "includeSubfolders" | "randomSeed"
>;

function storedZoom(): number {
  if (!globalThis.window) return ZOOM_DEFAULT;
  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(parsed) ? clampZoom(parsed) : ZOOM_DEFAULT;
  } catch {
    return ZOOM_DEFAULT;
  }
}

/** This computer's view settings, which a folder shows until it has its own. */
export function sharedViewSettings(): FolderViewSettings {
  const layout = readViewPref("view");
  return {
    layout: layout && isLayoutValue(layout) ? layout : "waterfall",
    sortKey: readViewPref("sort") ?? "savedAt",
    sortDir: readViewPref("dir") === "asc" ? "asc" : "desc",
    zoom: storedZoom(),
    includeSubfolders: readViewPref("subfolders") !== "0",
    randomSeed: readViewPref("seed") ?? "pond",
  };
}

let queue = Promise.resolve();

/**
 * Saves only these fields; main merges them into what the Library has now. A folder's
 * first settings also keep the view it was showing, so giving it an icon doesn't change its layout.
 */
export function saveFolderPresentation(
  id: string,
  patch: Partial<FolderPresentation>,
): Promise<void> {
  const operation = queue.then(async () => {
    const prefs = await loadPrefs();
    await savePrefsSection("folderViews", {
      [id]: prefs.folderViews[id]
        ? patch
        : { ...sharedViewSettings(), ...patch },
    });
  });
  queue = operation.catch(() => {});
  return operation;
}
