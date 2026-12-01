import { lazy, Suspense, useDeferredValue, useMemo } from "react";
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
import { usePrefs } from "@/shared/state/prefs";

const SaveInspector = lazy(async () => {
  const module = await import("@/features/saves/components/detail/pane");
  return { default: module.SaveInspector };
});

const EmptySaveInspector = lazy(async () => {
  const module = await import("@/features/saves/components/detail/pane");
  return { default: module.EmptySaveInspector };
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

export function SaveDetails() {
  const currentIds = useInspectorSaveIds();
  /** The inspector renders after the selection paints, and a held arrow key skips the saves it passes. */
  const deferredIds = useDeferredValue(currentIds);
  /** Deferring only helps between two selections; a first selection never waits behind "Nothing Selected". */
  const saveIds =
    deferredIds.length === 0 && currentIds.length > 0
      ? currentIds
      : deferredIds;
  const saveId = saveIds[0];
  const memberships = useFolderMemberships();
  const folders = useFolders();
  const [folderViews] = usePrefs("folderViews");
  return useMemo(() => {
    if (!saveId) {
      return (
        <Suspense fallback={null}>
          <EmptySaveInspector />
        </Suspense>
      );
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
            count: saveIds.reduce(
              (total, id) =>
                total + ((memberships[id] ?? []).includes(folder.id) ? 1 : 0),
              0,
            ),
          }))}
        />
      </Suspense>
    );
  }, [folderViews, folders, memberships, saveId, saveIds]);
}
