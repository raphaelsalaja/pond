import { watchedFolderFlow } from "@/features/sources/state/watched-folder-flow";
import { notify } from "@/shared/lib/toast";

/** Why a picked folder can't be watched. Nested folders would scan the same files twice. */
const REFUSED: Record<"watched" | "inside" | "contains" | "library", string> = {
  watched: "Pond already watches that folder.",
  inside: "That folder is inside one Pond already watches.",
  contains: "That folder holds one Pond already watches.",
  library: "Pond can't watch its own library folder.",
};

/**
 * Adds a folder to watch, or points the folder `id` at a new one. A folder that
 * is, sits inside or holds one already watched, or the library, changes nothing.
 */
export async function pickWatchedFolder(id?: string): Promise<void> {
  const result = await window.pond.query(
    "autoImport.pickFolder",
    id ? { id } : {},
  );
  if (result.ok) {
    watchedFolderFlow.added();
    return;
  }
  if (result.reason === "cancelled" || result.reason === "missing") return;
  notify({ id: "watched-folder-refused", title: REFUSED[result.reason] });
}
