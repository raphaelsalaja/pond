import { compareVersions, parseChangelogEntry } from "@pond/schema/changelog";
import type { ChangelogEntry } from "@pond/schema/changelog";
import log from "electron-log/renderer";

const sources = import.meta.glob<string>(
  "../../../../../../../../changelog/*.md",
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
);

const media = import.meta.glob<string>(
  "../../../../../../../../changelog/media/*",
  {
    query: "?url",
    import: "default",
    eager: true,
  },
);

const MEDIA_URLS = new Map(
  Object.entries(media).map(([path, url]) => [path.split("/").at(-1), url]),
);

/** The bundled URL for an entry's `media` file, or undefined when the entry has none. */
export function mediaUrl(entry: ChangelogEntry): string | undefined {
  return entry.media ? MEDIA_URLS.get(entry.media) : undefined;
}

function parseAll(files: Record<string, string>): Array<ChangelogEntry> {
  const entries: Array<ChangelogEntry> = [];
  for (const [path, source] of Object.entries(files)) {
    try {
      entries.push(parseChangelogEntry(source));
    } catch (error) {
      log.warn(`[pond changelog] skipped ${path}`, error);
    }
  }
  return entries.sort((a, b) => compareVersions(b.version, a.version));
}

/** Every bundled entry, newest first. */
export const CHANGELOG: ReadonlyArray<ChangelogEntry> = parseAll(sources);

export const CHANGELOG_FILE_COUNT = Object.keys(sources).length;

/** Whether any entry came out after `lastSeen`, up to `current`. A first run counts only `current`, and only for an existing Library. */
export function hasUnseenEntry({
  entries,
  current,
  lastSeen,
  hasSaves,
}: {
  entries: ReadonlyArray<ChangelogEntry>;
  current: string;
  lastSeen: string | null;
  hasSaves: boolean;
}): boolean {
  if (current.includes("-")) {
    return false;
  }
  if (lastSeen === null) {
    return hasSaves && entries.some((e) => e.version === current);
  }
  return entries.some(
    (e) =>
      compareVersions(e.version, lastSeen) > 0 &&
      compareVersions(e.version, current) <= 0,
  );
}
