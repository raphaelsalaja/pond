/** Words a minute, the same pace the article viewer reads at. */
const READING_PACE = 230;

export interface DocumentStats {
  words: number;
  characters: number;
  minutes: number;
}

const MARKUP = /[#>*_~`|[\]()!]+/g;

/** Counts the words a reader sees, not the Markdown punctuation around them. */
export function documentStats(markdown: string): DocumentStats {
  const text = markdown
    .replaceAll(/```[^\n]*\n/g, "")
    .replaceAll(/\]\([^)]*\)/g, "]")
    .replaceAll(MARKUP, " ");
  const words = text
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  const characters = text.replaceAll(/\s+/g, " ").trim().length;
  return {
    words,
    characters,
    minutes: words === 0 ? 0 : Math.max(1, Math.round(words / READING_PACE)),
  };
}
