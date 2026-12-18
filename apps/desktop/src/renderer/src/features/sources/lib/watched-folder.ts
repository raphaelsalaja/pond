import { messages } from "@shared/i18n";
import { watchedFolderFlow } from "@/features/sources/state/watched-folder-flow";
import { notify } from "@/shared/lib/toast";

const t = messages("sources");

/** Why a picked folder can't be watched. Nested folders would scan the same files twice. */
const REFUSED: Record<"watched" | "inside" | "contains" | "library", string> = {
  watched: t("folderAlreadyWatchedMessage"),
  inside: t("folderInsideWatchedMessage"),
  contains: t("folderContainsWatchedMessage"),
  library: t("folderIsLibraryMessage"),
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
