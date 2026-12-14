import { EXCERPT_FILES_HOST, POND_PROTOCOL } from "@shared/constants";

const SNAPSHOT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/**
 * Where a snapshot image loads from. Only links into the Excerpt's own
 * `<id>.files/` folder load; anything else shows its alt text.
 */
export function excerptImageUrl(id: string, src: string): string | null {
  const prefix = `${id}.files/`;
  if (!src.startsWith(prefix)) return null;
  const name = src.slice(prefix.length);
  if (!SNAPSHOT_FILE.test(name) || name.includes("..")) return null;
  return `${POND_PROTOCOL}://${EXCERPT_FILES_HOST}/${id}.files/${name}`;
}
