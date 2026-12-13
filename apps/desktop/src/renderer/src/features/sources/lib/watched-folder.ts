import { watchedFolderFlow } from "@/features/sources/state/watched-folder-flow";

/**
 * Adds a folder to watch, or points the folder `id` at a new one. Picking a
 * folder that is already watched changes nothing.
 */
export async function pickWatchedFolder(id?: string): Promise<void> {
  const result = await window.pond.query(
    "autoImport.pickFolder",
    id ? { id } : {},
  );
  if (result.ok) watchedFolderFlow.added();
}
