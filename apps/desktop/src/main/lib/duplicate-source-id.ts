/**
 * Two computers sharing a Library can each save the same post before either sees the other's copy.
 * The index keeps `(source, source_id)` unique, so the copy saved later is indexed under this key
 * until the Duplicate is merged. The key lives only in the index: the Library on disk keeps the
 * post's real Source ID.
 */
const DUPLICATE_MARKER = "#pond-duplicate:";

export function duplicateSourceId(sourceId: string, saveId: string): string {
  return `${sourceId}${DUPLICATE_MARKER}${saveId}`;
}

/** The post's real Source ID, whether or not the index holds this Save as a Duplicate. */
export function canonicalSourceId(stored: string): string {
  const marker = stored.lastIndexOf(DUPLICATE_MARKER);
  return marker === -1 ? stored : stored.slice(0, marker);
}

/** A SQL `LIKE` pattern for these keys; the marker holds no `LIKE` wildcards. */
export const DUPLICATE_SOURCE_ID_PATTERN = `%${DUPLICATE_MARKER}%`;

export function isDuplicateSourceId(stored: string): boolean {
  return stored.includes(DUPLICATE_MARKER);
}
