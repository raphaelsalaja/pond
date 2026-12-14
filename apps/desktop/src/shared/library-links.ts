export function librarySaveLink(libraryId: string, saveId: string): string {
  const url = new URL(`pond://item/${encodeURIComponent(saveId)}`);
  url.searchParams.set("library", libraryId);
  return url.toString();
}

/** A link to one Excerpt. Opening it shows the passage in its source. */
export function libraryExcerptLink(
  libraryId: string,
  excerptId: string,
): string {
  const url = new URL(`pond://excerpt/${encodeURIComponent(excerptId)}`);
  url.searchParams.set("library", libraryId);
  return url.toString();
}

const EXCERPT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** The Excerpt a `pond://excerpt/<id>` link opens, and the Library it names, or null for any other link. */
export function excerptLinkTarget(
  href: string,
): { id: string; library: string | null } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "pond:" || url.hostname !== "excerpt") return null;
  const id = url.pathname.replace(/^\//, "");
  if (!EXCERPT_ID.test(id)) return null;
  return { id, library: url.searchParams.get("library") };
}

export function libraryFolderLink(libraryId: string, folderId: string): string {
  const url = new URL(`pond://folder/${encodeURIComponent(folderId)}`);
  url.searchParams.set("library", libraryId);
  return url.toString();
}

export function librarySavedViewLink(
  libraryId: string,
  viewId: string,
): string {
  const url = new URL(`pond://view/${encodeURIComponent(viewId)}`);
  url.searchParams.set("library", libraryId);
  return url.toString();
}

export function linkMatchesLibrary(url: URL, libraryId: string): boolean {
  const expected = url.searchParams.get("library");
  return !expected || expected === libraryId;
}

const SAVE_LINKS = /pond:\/\/item\/([^/?#\s)\]>"']+)/g;

/** Every Save a Note's Markdown links to with `pond://item/<id>`, once each. */
export function linkedSaveIds(markdown: string): Set<string> {
  const ids = new Set<string>();
  for (const match of markdown.matchAll(SAVE_LINKS)) {
    try {
      ids.add(decodeURIComponent(match[1] ?? ""));
    } catch {
      /** A malformed escape isn't a link to any Save. */
    }
  }
  ids.delete("");
  return ids;
}
