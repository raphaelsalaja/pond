import { getAppHistory } from "@/shared/lib/app-router";

export const EXPLORE_PATH = "/explore";

/**
 * The Explore map for the whole Library, or for one Folder and its subfolders. With `saveId`, Explore flies to that Save
 * and previews it once the map is drawn.
 */
function explorePath(folderId?: string, saveId?: string): string {
  const search = new URLSearchParams();
  if (folderId) search.set("folder", folderId);
  if (saveId) search.set("focus", saveId);
  const query = search.toString();
  return query ? `${EXPLORE_PATH}?${query}` : EXPLORE_PATH;
}

export function openExplore(
  folderId?: string,
  { saveId }: { saveId?: string } = {},
): void {
  getAppHistory()?.push(explorePath(folderId, saveId));
}
