import { Suspense, useDeferredValue, useEffect, useMemo } from "react";
import {
  useFolderMemberships,
  useFolders,
} from "@/features/library/state/folders";
import { useOpenSaveId } from "@/features/saves/lib/save-nav";
import {
  usePrimarySelection,
  useSelectedIds,
  useSelectionCursor,
} from "@/features/saves/state/selection";
import {
  lazyWithPreload,
  preloadWhenIdle,
} from "@/shared/lib/lazy-with-preload";
import { usePrefs } from "@/shared/state/prefs";

const SaveInspector = lazyWithPreload(async () => {
  const module = await import("@/features/saves/components/detail/pane");
  return module.SaveInspector;
});

const EmptySaveInspector = lazyWithPreload(async () => {
  const module = await import("@/features/saves/components/detail/pane");
  return module.EmptySaveInspector;
});

/** The open Save stays singular; the library inspector follows the current selection. */
export function inspectorSaveIds(input: {
  routeId: string | null;
  selected: ReadonlyArray<string>;
  primary: string | null;
  cursor: string | null;
}): Array<string> {
  if (input.routeId) {
    return [input.routeId];
  }
  if (input.selected.length > 0) {
    return [...input.selected];
  }
  if (input.primary) {
    return [input.primary];
  }
  if (input.cursor) {
    return [input.cursor];
  }
  return [];
}

function useInspectorSaveIds(): Array<string> {
  const routeId = useOpenSaveId();
  const selected = useSelectedIds();
  const primary = usePrimarySelection();
  const cursor = useSelectionCursor();
  return useMemo(
    () => inspectorSaveIds({ routeId, selected, primary, cursor }),
    [routeId, selected, primary, cursor],
  );
}

/** The Details pane for the open Save or the selection, or for `saveId` alone when given, as Explore's card view does. */
export function SaveDetails({ saveId: only }: { saveId?: string } = {}) {
  const followed = useInspectorSaveIds();
  const currentIds = useMemo(
    () => (only ? [only] : followed),
    [only, followed],
  );
  /** The inspector renders after the selection paints, and a held arrow key skips the saves it passes. */
  const deferredIds = useDeferredValue(currentIds);
  /** Deferring only helps between two selections, so neither a first selection nor "Nothing Selected" waits behind the other. */
  const saveIds =
    deferredIds.length === 0 || currentIds.length === 0
      ? currentIds
      : deferredIds;
  const saveId = saveIds[0];
  const memberships = useFolderMemberships();
  const folders = useFolders();
  const [folderViews] = usePrefs("folderViews");
  useEffect(
    () => preloadWhenIdle(SaveInspector.preload, EmptySaveInspector.preload),
    [],
  );
  return useMemo(() => {
    if (!saveId) {
      return (
        <Suspense fallback={null}>
          <EmptySaveInspector />
        </Suspense>
      );
    }
    /** One pass over the selection; counting per folder was folders × Saves on every selection change. */
    const counts = new Map<string, number>();
    for (const id of saveIds) {
      for (const folderId of memberships[id] ?? []) {
        counts.set(folderId, (counts.get(folderId) ?? 0) + 1);
      }
    }
    return (
      <Suspense fallback={null}>
        <SaveInspector
          saveId={saveId}
          saveIds={saveIds}
          folders={folders.map((folder) => ({
            id: folder.id,
            name: folder.name,
            parentId: folder.parentId,
            icon: folderViews[folder.id]?.icon,
            color: folder.color,
            count: counts.get(folder.id) ?? 0,
          }))}
        />
      </Suspense>
    );
  }, [folderViews, folders, memberships, saveId, saveIds]);
}
