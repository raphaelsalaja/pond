/**
 * Position keys place one item in an order without touching the rest. A key is a base-62
 * fraction between 0 and 1, written without its trailing zeros, so plain string comparison
 * sorts keys the way their values do. There is always room for a key between two others.
 */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

function digit(key: string, at: number): number {
  const char = key[at];
  if (char === undefined) return 0;
  const value = DIGITS.indexOf(char);
  if (value < 0) throw new RangeError(`"${key}" is not a position key.`);
  return value;
}

/** True for a non-empty run of base-62 digits that doesn't end in a zero. */
export function isPositionKey(key: string): boolean {
  return /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(key);
}

/** `low` is "" for the start of the order and `high` null for its end. */
function midpoint(low: string, high: string | null): string {
  if (high !== null) {
    let shared = 0;
    while (shared < high.length && digit(low, shared) === digit(high, shared)) {
      shared += 1;
    }
    if (shared > 0) {
      return (
        high.slice(0, shared) + midpoint(low.slice(shared), high.slice(shared))
      );
    }
  }
  const lowDigit = digit(low, 0);
  const highDigit = high === null ? BASE : digit(high, 0);
  if (highDigit - lowDigit > 1) {
    return DIGITS.charAt(Math.round((lowDigit + highDigit) / 2));
  }
  if (high !== null && high.length > 1) return high.charAt(0);
  return DIGITS.charAt(lowDigit) + midpoint(low.slice(1), null);
}

/** A key that sorts after `low` and before `high`. Null stands for the start or the end. */
export function keyBetween(low: string | null, high: string | null): string {
  if (low !== null && !isPositionKey(low)) {
    throw new RangeError(`"${low}" is not a position key.`);
  }
  if (high !== null && !isPositionKey(high)) {
    throw new RangeError(`"${high}" is not a position key.`);
  }
  if (low !== null && high !== null && low >= high) {
    throw new RangeError(`"${low}" doesn't sort before "${high}".`);
  }
  return midpoint(low ?? "", high);
}

/**
 * `count` keys in order between `low` and `high`, split in halves so they stay short.
 * The same input always gives the same keys, so two devices that place the same Saves agree.
 */
export function keysBetween(
  low: string | null,
  high: string | null,
  count: number,
): Array<string> {
  if (count <= 0) return [];
  const middle = keyBetween(low, high);
  const before = Math.floor((count - 1) / 2);
  return [
    ...keysBetween(low, middle, before),
    middle,
    ...keysBetween(middle, high, count - 1 - before),
  ];
}

/** Sorts by key, then by id where two devices gave the same key, so every device shows one order. */
export function comparePositions(
  a: { key: string; id: string },
  b: { key: string; id: string },
): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
