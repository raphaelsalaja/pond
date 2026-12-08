export interface FishSelection {
  readonly ids: ReadonlyArray<string>;
  readonly anchor: string | null;
}

export interface SelectKeys {
  /** Cmd on macOS, Ctrl elsewhere. */
  toggle: boolean;
  range: boolean;
}

export const EMPTY_SELECTION: FishSelection = { ids: [], anchor: null };

/**
 * The next selection after a click on `id` in the rows `ordered` top to bottom.
 * A plain click clears it; the open fish counts as selected until a modifier click extends it.
 */
export function selectFish(
  state: FishSelection,
  id: string,
  keys: SelectKeys,
  ordered: ReadonlyArray<string>,
  open: string | null,
): FishSelection {
  const opened = open !== null && ordered.includes(open) ? open : null;
  const base =
    state.ids.length > 0 ? state.ids : opened !== null ? [opened] : [];
  if (keys.range) {
    const anchor =
      state.anchor !== null && ordered.includes(state.anchor)
        ? state.anchor
        : (opened ?? id);
    const from = ordered.indexOf(anchor);
    const to = ordered.indexOf(id);
    if (from < 0 || to < 0) return state;
    const range = ordered.slice(Math.min(from, to), Math.max(from, to) + 1);
    const ids = keys.toggle ? [...new Set([...base, ...range])] : range;
    return { ids: inOrder(ids, ordered), anchor };
  }
  if (keys.toggle) {
    const ids = base.includes(id)
      ? base.filter((entry) => entry !== id)
      : [...base, id];
    return { ids: inOrder(ids, ordered), anchor: id };
  }
  return { ids: [], anchor: id };
}

/** Drops ids that left the rows, such as a fish that was pinned or deleted. */
export function retainFish(
  state: FishSelection,
  ordered: ReadonlyArray<string>,
): FishSelection {
  const ids = state.ids.filter((id) => ordered.includes(id));
  const anchor =
    state.anchor !== null && ordered.includes(state.anchor)
      ? state.anchor
      : null;
  if (ids.length === state.ids.length && anchor === state.anchor) return state;
  return { ids, anchor };
}

function inOrder(
  ids: ReadonlyArray<string>,
  ordered: ReadonlyArray<string>,
): Array<string> {
  const chosen = new Set(ids);
  return ordered.filter((id) => chosen.has(id));
}
