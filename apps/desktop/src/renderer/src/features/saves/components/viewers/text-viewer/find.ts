/** Names of the CSS highlights the note's Find paints; styled with `::highlight()`. */
const FIND_HIGHLIGHT = "pond-note-find";
const FIND_CURRENT_HIGHLIGHT = "pond-note-find-current";

/** Every case-insensitive match of `query` in the text under `root`, in reading order. */
export function findRanges(root: HTMLElement, query: string): Array<Range> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const ranges: Array<Range> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.toLocaleLowerCase() ?? "";
    let index = text.indexOf(needle);
    while (index >= 0) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      ranges.push(range);
      index = text.indexOf(needle, index + needle.length);
    }
  }
  return ranges;
}

/** Paints the matches, with the current one apart, and scrolls it into view. */
export function paintMatches(
  ranges: ReadonlyArray<Range>,
  current: number,
  reduceMotion: boolean,
): void {
  if (!("highlights" in CSS)) return;
  const active = ranges[current];
  CSS.highlights.set(
    FIND_HIGHLIGHT,
    new Highlight(...ranges.filter((range) => range !== active)),
  );
  if (active) {
    CSS.highlights.set(FIND_CURRENT_HIGHLIGHT, new Highlight(active));
    active.startContainer.parentElement?.scrollIntoView({
      block: "center",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  } else {
    CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
  }
}

export function clearMatches(): void {
  if (!("highlights" in CSS)) return;
  CSS.highlights.delete(FIND_HIGHLIGHT);
  CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
}
