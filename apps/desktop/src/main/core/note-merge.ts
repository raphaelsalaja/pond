/** Past this many line pairs a Note is rewritten wholesale anyway, so the merge keeps both sides instead of grinding. */
const MAX_COMPARED_LINES = 4000;

function sameLines(a: Array<string>, b: Array<string>): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

/** The positions in `after` that each line of `base` survives as, by longest common subsequence. */
function matchedLines(
  base: Array<string>,
  after: Array<string>,
): Array<number> {
  const width = after.length + 1;
  const lengths = new Uint32Array((base.length + 1) * width);
  const at = (row: number, column: number) =>
    lengths[row * width + column] ?? 0;
  for (let i = base.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        base[i] === after[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const matched = base.map(() => -1);
  let i = 0;
  let j = 0;
  while (i < base.length && j < after.length) {
    if (base[i] === after[j]) {
      matched[i] = j;
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return matched;
}

function mergedChunk(
  base: Array<string>,
  mine: Array<string>,
  theirs: Array<string>,
): Array<string> {
  if (sameLines(mine, base)) return theirs;
  if (sameLines(theirs, base)) return mine;
  if (sameLines(mine, theirs)) return mine;
  return [...mine, ...theirs];
}

function mergeMiddle(
  base: Array<string>,
  mine: Array<string>,
  theirs: Array<string>,
): Array<string> {
  if (
    base.length * mine.length > MAX_COMPARED_LINES * MAX_COMPARED_LINES ||
    base.length * theirs.length > MAX_COMPARED_LINES * MAX_COMPARED_LINES
  ) {
    return mergedChunk(base, mine, theirs);
  }
  const mineMatched = matchedLines(base, mine);
  const theirsMatched = matchedLines(base, theirs);
  const anchors = base.flatMap((_, index) =>
    (mineMatched[index] ?? -1) >= 0 && (theirsMatched[index] ?? -1) >= 0
      ? [index]
      : [],
  );
  const out: Array<string> = [];
  let baseAt = 0;
  let mineAt = 0;
  let theirsAt = 0;
  for (const anchor of anchors) {
    out.push(
      ...mergedChunk(
        base.slice(baseAt, anchor),
        mine.slice(mineAt, mineMatched[anchor]),
        theirs.slice(theirsAt, theirsMatched[anchor]),
      ),
      base[anchor] ?? "",
    );
    baseAt = anchor + 1;
    mineAt = (mineMatched[anchor] ?? -1) + 1;
    theirsAt = (theirsMatched[anchor] ?? -1) + 1;
  }
  out.push(
    ...mergedChunk(
      base.slice(baseAt),
      mine.slice(mineAt),
      theirs.slice(theirsAt),
    ),
  );
  return out;
}

/** Three-way line merge for a Note: either side's own edit wins alone, and edits to the same place both stay. */
export function mergeNoteText(
  base: string,
  mine: string,
  theirs: string,
): string {
  if (theirs === base) return mine;
  if (mine === base) return theirs;
  const baseLines = base.trimEnd().split("\n");
  const mineLines = mine.trimEnd().split("\n");
  const theirsLines = theirs.trimEnd().split("\n");
  let prefix = 0;
  while (
    prefix < baseLines.length &&
    prefix < mineLines.length &&
    prefix < theirsLines.length &&
    baseLines[prefix] === mineLines[prefix] &&
    baseLines[prefix] === theirsLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < baseLines.length - prefix &&
    suffix < mineLines.length - prefix &&
    suffix < theirsLines.length - prefix &&
    baseLines[baseLines.length - 1 - suffix] ===
      mineLines[mineLines.length - 1 - suffix] &&
    baseLines[baseLines.length - 1 - suffix] ===
      theirsLines[theirsLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const middle = (lines: Array<string>) =>
    lines.slice(prefix, lines.length - suffix);
  const merged = mergeMiddle(
    middle(baseLines),
    middle(mineLines),
    middle(theirsLines),
  );
  return [
    ...baseLines.slice(0, prefix),
    ...merged,
    ...baseLines.slice(baseLines.length - suffix),
  ].join("\n");
}
