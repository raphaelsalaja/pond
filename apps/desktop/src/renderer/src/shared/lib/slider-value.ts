/** A slider reports one value or a list of thumb values. */
export function isValueList(
  value: number | ReadonlyArray<number>,
): value is ReadonlyArray<number> {
  return Array.isArray(value);
}
