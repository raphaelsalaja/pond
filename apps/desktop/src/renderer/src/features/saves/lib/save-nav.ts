import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { noteDock } from "@/features/saves/state/note-dock";
import { resultNavigation } from "@/features/saves/state/result-navigation";
import { saveSplit } from "@/features/saves/state/save-split";
import { primarySelection, selection } from "@/features/saves/state/selection";
import { searchText } from "@/features/search/schemas";
import { useRouteLocation } from "@/shared/hooks/use-route-location";
import { latestSearch, writeSearch } from "@/shared/lib/route-search";

interface SaveSearch {
  readonly save?: unknown;
}

/** Numeric ids arrive JSON-parsed from hand-written links. */
function saveIdFromSearch(search: SaveSearch): string | null {
  return searchText.parse(search.save) || null;
}

/** The Save open over the current route, read from the committed location. */
export function useOpenSaveId(): string | null {
  return useRouteLocation((location) => saveIdFromSearch(location.search));
}

export function openSaveId(): string | null {
  return saveIdFromSearch(latestSearch());
}

/** The docked Note while its pane shows. The split hides the pane, so there the Note opens in the viewer like any Save. */
function paneNoteId(): string | null {
  return saveSplit.active() ? null : noteDock.get();
}

/**
 * Opens over the current route, so closing returns to exactly what was behind it.
 * The docked Note keeps its one editing session in the pane, so opening it focuses the pane instead.
 */
export function openSave(
  id: string,
  options: { replace?: boolean } = {},
): void {
  if (id === paneNoteId()) {
    noteDock.focus();
    return;
  }
  primarySelection.set(id);
  selection.setCursor(id);
  const replace = options.replace ?? openSaveId() !== null;
  writeSearch({ save: id }, { replace });
}

/** Moves on when the open Save leaves its results, so a move or trash keeps the preview going. The docked Note stays in its pane. */
export function followDeparture(id: string): () => void {
  return resultNavigation.watchDeparture(id, (next) => {
    if (selection.getCursor() !== id) return;
    if (next && next !== paneNoteId()) openSave(next, { replace: true });
    else closeSave();
  });
}

/**
 * Drops the step when the viewer has already moved on, so a slow page load cannot jump back.
 * Steps past the docked Note, which stays in its pane.
 */
export function stepSave(id: string, delta: number): void {
  void resultNavigation.next(id, delta).then(async (found) => {
    const next =
      found !== null && found === paneNoteId()
        ? await resultNavigation.next(found, delta)
        : found;
    if (!next || selection.getCursor() !== id) return;
    await ensureSaves([next]);
    if (selection.getCursor() !== id) return;
    openSave(next);
  });
}

export function closeSave(options: { replace?: boolean } = {}): void {
  primarySelection.set(selection.getCursor());
  writeSearch({ save: undefined }, options);
}

export function syncPrimaryFromSearch(search: SaveSearch): void {
  const primary = saveIdFromSearch(search) ?? selection.getCursor();
  if (primarySelection.get() !== primary) primarySelection.set(primary);
}
