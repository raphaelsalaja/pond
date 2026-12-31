import { EXCERPT_FILES_HOST, POND_PROTOCOL } from "@shared/constants";
import { mediaHost } from "@shared/media-library";
import { mediaLibraryKey } from "@/shared/lib/library-scope";

const SNAPSHOT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/**
 * Where a snapshot image loads from. Only links into the Excerpt's own
 * `<id>.files/` folder load; anything else, such as an outside address the
 * Note linked to, shows its alt text.
 */
export function excerptImageUrl(id: string, src: string): string | null {
  const prefix = `${id}.files/`;
  if (!src.startsWith(prefix)) return null;
  const name = decodedName(src.slice(prefix.length));
  if (name === null) return null;
  if (!SNAPSHOT_FILE.test(name) || name.includes("..")) return null;
  return `${POND_PROTOCOL}://${mediaHost(EXCERPT_FILES_HOST, mediaLibraryKey())}/${id}.files/${name}`;
}

function decodedName(name: string): string | null {
  try {
    return decodeURIComponent(name);
  } catch {
    return null;
  }
}
