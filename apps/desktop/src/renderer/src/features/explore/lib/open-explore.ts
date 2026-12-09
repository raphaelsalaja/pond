import { getAppHistory } from "@/shared/lib/app-router";

/** The Explore map for the whole Library, or for one Folder and its subfolders. */
function explorePath(folderId?: string): string {
  return folderId
    ? `/explore?${new URLSearchParams({ folder: folderId }).toString()}`
    : "/explore";
}

export function openExplore(folderId?: string): void {
  getAppHistory()?.push(explorePath(folderId));
}
