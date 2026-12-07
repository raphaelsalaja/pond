const SAVE_LINK = /^pond:\/\/item\/([^/?#]+)/;

/** The link title that marks a `pond://item/<id>` link on its own line as an embedded Save. */
export const SAVE_EMBED_TITLE = "embed";

/** The Save a `pond://item/<id>` link points at, or null for any other link. */
export function saveIdFromLink(href: string): string | null {
  const match = SAVE_LINK.exec(href);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function saveLink(id: string): string {
  return `pond://item/${encodeURIComponent(id)}`;
}

/**
 * The Save an embed link shows, or null for a plain link. An embed is a
 * `[Title](pond://item/<id> "embed")` link alone on its line, so any other
 * Markdown reader still shows a link to the Save.
 */
export function saveIdFromEmbedLink(
  href: string,
  title: string | null | undefined,
): string | null {
  return title === SAVE_EMBED_TITLE ? saveIdFromLink(href) : null;
}
