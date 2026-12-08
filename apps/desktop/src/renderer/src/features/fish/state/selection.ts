import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import { EMPTY_SELECTION, retainFish, selectFish } from "../lib/selection";
import type { FishSelection, SelectKeys } from "../lib/selection";

const store = new Store<FishSelection>(EMPTY_SELECTION);

export const fishSelection = {
  ids(): ReadonlyArray<string> {
    return store.state.ids;
  },
  /** Applies a row click; returns true when the click should open the fish. */
  click(
    id: string,
    keys: SelectKeys,
    ordered: ReadonlyArray<string>,
    open: string | null,
  ): boolean {
    store.setState((state) => selectFish(state, id, keys, ordered, open));
    return !keys.toggle && !keys.range;
  },
  retain(ordered: ReadonlyArray<string>): void {
    store.setState((state) => retainFish(state, ordered));
  },
  clear(): void {
    store.setState((state) =>
      state.ids.length === 0 && state.anchor === null ? state : EMPTY_SELECTION,
    );
  },
};

export function useFishSelectionSize(): number {
  return useSelector(store, (state) => state.ids.length);
}

export function useFishSelected(id: string): boolean {
  return useSelector(store, (state) => state.ids.includes(id));
}
