/** Counts Saves for a label, such as "3 items". */
export function saveCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}
