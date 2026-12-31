import {
  readLibraryStored,
  writeLibraryStored,
} from "@/shared/lib/library-scope";

const RECENT_FOLDER_DESTINATIONS_KEY = "pond:recent-folder-destinations";

export function recentFolderIds(): Array<string> {
  try {
    return (
      readLibraryStored(RECENT_FOLDER_DESTINATIONS_KEY)
        ?.split("\n")
        .filter(Boolean) ?? []
    );
  } catch {
    return [];
  }
}

export function rememberFolderDestinations(ids: ReadonlyArray<string>): void {
  if (ids.length === 0) {
    return;
  }
  try {
    writeLibraryStored(
      RECENT_FOLDER_DESTINATIONS_KEY,
      [...new Set([...ids, ...recentFolderIds()])].slice(0, 10).join("\n"),
    );
  } catch {
    /** Storage can be full or blocked; recent destinations are a convenience. */
  }
}

export function lastUsedFolderId(): string | null {
  return recentFolderIds()[0] ?? null;
}
