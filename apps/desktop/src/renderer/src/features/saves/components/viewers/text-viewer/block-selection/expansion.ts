export type CanonicalBlockDirection = -1 | 1;

export interface CanonicalBlockRange {
  anchorKey: string;
  focusKey: string;
}

export interface CanonicalBlockExpansion {
  keys: Array<string>;
  range: CanonicalBlockRange | null;
  changed: boolean;
  reason: "changed" | "boundary" | "non-contiguous" | "empty";
}

function keyAt<Value>(values: ReadonlyArray<Value>, index: number): Value {
  const value = values[index];
  if (value === undefined) throw new Error("Missing canonical block key");
  return value;
}

function unchanged(
  keys: Array<string>,
  range: CanonicalBlockRange | null,
  reason: CanonicalBlockExpansion["reason"],
): CanonicalBlockExpansion {
  return { keys, range, changed: false, reason };
}

export function expandCanonicalBlockSelection(
  blockKeys: ReadonlyArray<string>,
  selectedKeys: ReadonlyArray<string>,
  direction: CanonicalBlockDirection,
  activeRange: CanonicalBlockRange | null,
): CanonicalBlockExpansion {
  const indexes: Array<number> = [];
  for (const key of selectedKeys) {
    const index = blockKeys.indexOf(key);
    if (index >= 0 && !indexes.includes(index)) indexes.push(index);
  }
  if (indexes.length === 0) return unchanged([], null, "empty");
  indexes.sort((a, b) => a - b);
  const orderedKeys = indexes.map((index) => keyAt(blockKeys, index));
  const startIndex = indexes.at(0);
  const endIndex = indexes.at(-1);
  if (startIndex === undefined || endIndex === undefined) {
    return unchanged([], null, "empty");
  }
  for (let index = 1; index < indexes.length; index += 1) {
    if (keyAt(indexes, index) !== keyAt(indexes, index - 1) + 1) {
      return unchanged(orderedKeys, null, "non-contiguous");
    }
  }

  let anchorIndex: number | null = null;
  let focusIndex: number | null = null;
  if (activeRange) {
    const anchor = blockKeys.indexOf(activeRange.anchorKey);
    const focus = blockKeys.indexOf(activeRange.focusKey);
    const endpoints =
      (anchor === startIndex && focus === endIndex) ||
      (anchor === endIndex && focus === startIndex);
    if (endpoints) {
      anchorIndex = anchor;
      focusIndex = focus;
    }
  }
  if (anchorIndex === null || focusIndex === null) {
    anchorIndex = direction === 1 ? startIndex : endIndex;
    focusIndex = direction === 1 ? endIndex : startIndex;
  }

  const range = {
    anchorKey: keyAt(blockKeys, anchorIndex),
    focusKey: keyAt(blockKeys, focusIndex),
  };
  const nextFocusIndex = focusIndex + direction;
  if (nextFocusIndex < 0 || nextFocusIndex >= blockKeys.length) {
    return unchanged(orderedKeys, range, "boundary");
  }

  const firstIndex = Math.min(anchorIndex, nextFocusIndex);
  const lastIndex = Math.max(anchorIndex, nextFocusIndex);
  return {
    keys: blockKeys.slice(firstIndex, lastIndex + 1),
    range: {
      anchorKey: keyAt(blockKeys, anchorIndex),
      focusKey: keyAt(blockKeys, nextFocusIndex),
    },
    changed: true,
    reason: "changed",
  };
}
