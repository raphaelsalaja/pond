export function chunk<T>(
  rows: ReadonlyArray<T>,
  size: number,
): Array<Array<T>> {
  const groups: Array<Array<T>> = [];
  for (let index = 0; index < rows.length; index += size) {
    groups.push(rows.slice(index, index + size));
  }
  return groups;
}
