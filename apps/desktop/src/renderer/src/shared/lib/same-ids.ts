/** Same ids in the same order. */
export function sameIds(
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
