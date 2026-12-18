import { comparePositions, isPositionKey, keysBetween } from "./position-keys";

/** The parts of a Folder's view that hold its Custom Order. */
export interface CustomOrderView {
  /** The order as one list of Save ids, from before Saves had keys. Its Saves get keys from their place in it. */
  manualOrder?: ReadonlyArray<string>;
  /** The keys moves gave, which win over a Save's place in `manualOrder`. A move writes only the Saves it moved. */
  positions?: Readonly<Record<string, string>>;
}

/** Save ids to their position keys. */
interface Positions {
  [saveId: string]: string;
}

/**
 * Each placed Save's key. Saves in the list from before keys get theirs from their place in it, the same on
 * every Mac and never written, so two Macs that each move a different Save write different keys and both moves stay.
 */
export function folderPositions(view: CustomOrderView | undefined): Positions {
  const listed = [...new Set(view?.manualOrder)];
  const keys = keysBetween(null, null, listed.length);
  return {
    ...Object.fromEntries(listed.map((id, index) => [id, keys[index] ?? ""])),
    ...Object.fromEntries(
      Object.entries(view?.positions ?? {}).filter(([, key]) =>
        isPositionKey(key),
      ),
    ),
  };
}

/** The placed Saves first to last. Saves without a place follow them where the Folder is shown. */
export function customOrder(view: CustomOrderView | undefined): Array<string> {
  if (!view?.positions) return [...new Set(view?.manualOrder)];
  return Object.entries(folderPositions(view))
    .map(([id, key]) => ({ id, key }))
    .sort(comparePositions)
    .map(({ id }) => id);
}

export function hasCustomOrder(view: CustomOrderView | undefined): boolean {
  return (
    Object.keys(view?.positions ?? {}).length > 0 ||
    Boolean(view?.manualOrder?.length)
  );
}

/** Keys that place Saves after the last placed one, in the order given. A Save that has a place keeps it. */
export function appendedPositions(
  positions: Readonly<Positions>,
  ids: ReadonlyArray<string>,
): Positions {
  const added = [...new Set(ids)].filter((id) => !Object.hasOwn(positions, id));
  const last = Object.values(positions).reduce<string | null>(
    (max, key) => (max === null || key > max ? key : max),
    null,
  );
  const keys = keysBetween(last, null, added.length);
  return Object.fromEntries(added.map((id, index) => [id, keys[index] ?? ""]));
}

/**
 * The new keys a move needs, given the whole order after it. Only the moved Saves get one, along with
 * any Saves without a place that now sit before a placed one. Where two Macs gave neighbors the same key,
 * those neighbors get new keys too, so there is room between them.
 */
export function movedPositions(
  positions: Readonly<Positions>,
  arranged: ReadonlyArray<string>,
  moving: ReadonlySet<string>,
): Positions {
  const last = arranged.findLastIndex(
    (id) => moving.has(id) || Object.hasOwn(positions, id),
  );
  const needs = arranged.map(
    (id, index) =>
      index <= last && (moving.has(id) || !Object.hasOwn(positions, id)),
  );
  const changed: Positions = {};
  const keyAt = (index: number): string | null => {
    const id = arranged[index];
    if (index < 0 || index > last || id === undefined) return null;
    return changed[id] ?? positions[id] ?? null;
  };
  let index = 0;
  while (index <= last) {
    if (!needs[index]) {
      index += 1;
      continue;
    }
    let low = index - 1;
    let high = index;
    while (high <= last && needs[high]) high += 1;
    for (;;) {
      const lowKey = keyAt(low);
      const highKey = keyAt(high);
      if (lowKey === null || highKey === null || lowKey < highKey) break;
      low -= 1;
      high += 1;
      while (high <= last && needs[high]) high += 1;
    }
    const keys = keysBetween(keyAt(low), keyAt(high), high - low - 1);
    arranged.slice(low + 1, high).forEach((id, offset) => {
      changed[id] = keys[offset] ?? "";
    });
    index = high;
  }
  return changed;
}
