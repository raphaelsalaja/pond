export interface LibrarySidebarCounts {
  library: number;
  uncategorized: number;
  untagged: number;
  recentlyAdded: number;
  recentlyUsed: number;
  splitPosts: number;
  notes: number;
  /** Notes and every other Save that reads as text, for the Notes scope All Text Saves. */
  textSaves: number;
  /** Saves needing review; snoozed ones are counted apart and never in the badge. */
  inbox: number;
  inboxSnoozed: number;
  trash: number;
  folders: Record<string, number>;
  foldersDownloading: Record<string, number>;
}
