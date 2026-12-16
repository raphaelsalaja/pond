import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import type { SaveListMode } from "@/features/saves/lib/list";

interface ViewContextState {
  readonly filteredIds: ReadonlyArray<string>;
  readonly mode: SaveListMode;
  /** Everything in the view, including pages that haven't loaded. */
  readonly total: number;
}

const store = new Store<ViewContextState>({
  filteredIds: [],
  mode: "library",
  total: 0,
});

export const libraryViewContext = {
  filteredIds(): ReadonlyArray<string> {
    return store.state.filteredIds;
  },
  mode(): SaveListMode {
    return store.state.mode;
  },
  set(
    filteredIds: ReadonlyArray<string>,
    mode: SaveListMode,
    total = filteredIds.length,
  ): void {
    store.setState((s) =>
      s.filteredIds === filteredIds && s.mode === mode && s.total === total
        ? s
        : { filteredIds, mode, total },
    );
  },
};

export function useViewMode(): SaveListMode {
  return useSelector(store, (s) => s.mode);
}

export function useViewTotal(): number {
  return useSelector(store, (s) => s.total);
}
