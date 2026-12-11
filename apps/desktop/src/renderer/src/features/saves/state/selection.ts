import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import { protectSaves } from "@/features/saves/state/pool";

interface SelectionState {
  readonly ids: ReadonlySet<string>;
  readonly anchor: string | null;
  readonly cursor: string | null;
  readonly snapshot: ReadonlyArray<string>;
  /** Set by a card's selection circle; keeps every circle shown until the selection empties. */
  readonly picking: boolean;
}

const initialSelection: SelectionState = {
  ids: new Set(),
  anchor: null,
  cursor: null,
  snapshot: [],
  picking: false,
};

const selectionStore = new Store<SelectionState>(initialSelection);

function withIds(
  state: SelectionState,
  next: Set<string>,
  anchor: string | null = state.anchor,
): SelectionState {
  return {
    cursor: state.cursor,
    ids: next,
    anchor,
    snapshot: Array.from(next),
    picking: state.picking && next.size > 0,
  };
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function setSelection(ids: Iterable<string>): void {
  selectionStore.setState((s) => {
    const next = new Set(ids);
    return sameIds(next, s.ids) ? s : withIds(s, next);
  });
}

function addToSelection(id: string): void {
  selectionStore.setState((s) => {
    if (s.ids.has(id)) return s;
    const next = new Set(s.ids);
    next.add(id);
    return withIds(s, next);
  });
}

function toggleSelection(id: string): void {
  selectionStore.setState((s) => {
    const next = new Set(s.ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return withIds(s, next);
  });
}

function removeFromSelection(gone: ReadonlySet<string>): void {
  selectionStore.setState((s) => {
    const anchor = s.anchor !== null && gone.has(s.anchor) ? null : s.anchor;
    const cursor = s.cursor !== null && gone.has(s.cursor) ? null : s.cursor;
    const kept = new Set([...s.ids].filter((id) => !gone.has(id)));
    if (
      kept.size === s.ids.size &&
      anchor === s.anchor &&
      cursor === s.cursor
    ) {
      return s;
    }
    return { ...withIds(s, kept, anchor), cursor };
  });
}

function clearSelection(): void {
  selectionStore.setState((s) => {
    if (
      s.ids.size === 0 &&
      s.anchor === null &&
      s.cursor === null &&
      !s.picking
    ) {
      return s;
    }
    return initialSelection;
  });
}

function setPicking(picking: boolean): void {
  selectionStore.setState((s) =>
    s.picking === picking ? s : { ...s, picking },
  );
}

function setSelectionAnchor(id: string): void {
  selectionStore.setState((s) => (s.anchor === id ? s : { ...s, anchor: id }));
}

function setSelectionRange(
  allIds: ReadonlyArray<string>,
  from: string,
  to: string,
): void {
  const fromIdx = allIds.indexOf(from);
  const toIdx = allIds.indexOf(to);
  if (fromIdx < 0 || toIdx < 0) return;
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  selectionStore.setState((s) => withIds(s, new Set(allIds.slice(lo, hi + 1))));
}

export const selection = {
  getCursor(): string | null {
    return selectionStore.state.cursor;
  },
  setCursor(cursor: string | null): void {
    selectionStore.setState((s) =>
      s.cursor === cursor ? s : { ...s, cursor },
    );
  },
  snapshot(): ReadonlyArray<string> {
    return selectionStore.state.snapshot;
  },
  has(id: string): boolean {
    return selectionStore.state.ids.has(id);
  },
  size(): number {
    return selectionStore.state.ids.size;
  },
  set(ids: Iterable<string>): void {
    setSelection(ids);
  },
  add(id: string): void {
    addToSelection(id);
  },
  toggle(id: string): void {
    toggleSelection(id);
  },
  remove(ids: ReadonlySet<string>): void {
    removeFromSelection(ids);
  },
  clear(): void {
    clearSelection();
  },
  setAnchor(id: string): void {
    setSelectionAnchor(id);
  },
  getAnchor(): string | null {
    return selectionStore.state.anchor;
  },
  setRange(allIds: ReadonlyArray<string>, from: string, to: string): void {
    setSelectionRange(allIds, from, to);
  },
  setPicking(picking: boolean): void {
    setPicking(picking);
  },
};

export function useSelectedIds(): ReadonlyArray<string> {
  return useSelector(selectionStore, (s) => s.snapshot);
}

export function useSelectionSize(): number {
  return useSelector(selectionStore, (s) => s.ids.size);
}

/** A single plain click also selects, so circles and the toolbar wait for a circle or a second Save. */
export function useSelectionActive(): boolean {
  return useSelector(
    selectionStore,
    (s) => s.ids.size > 1 || (s.picking && s.ids.size > 0),
  );
}
export function useSelectionCursor(): string | null {
  return useSelector(selectionStore, (s) => s.cursor);
}
export function useIsCursor(id: string): boolean {
  return useSelector(selectionStore, (s) => s.cursor === id);
}
export function useIsSelected(id: string): boolean {
  return useSelector(selectionStore, (s) => s.ids.has(id));
}

interface PrimaryState {
  readonly id: string | null;
}

export const primarySelectionStore = new Store<PrimaryState>({ id: null });

export const primarySelection = {
  get(): string | null {
    return primarySelectionStore.state.id;
  },
  set(next: string | null): void {
    primarySelectionStore.setState((s) => (s.id === next ? s : { id: next }));
  },
};

export function usePrimarySelection(): string | null {
  return useSelector(primarySelectionStore, (s) => s.id);
}

export function useIsPrimary(id: string): boolean {
  return useSelector(primarySelectionStore, (s) => s.id === id);
}

protectSaves(() => {
  const { ids, anchor, cursor } = selectionStore.state;
  return [...ids, anchor, cursor, primarySelectionStore.state.id];
});
