export interface VersionDiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/** Past this many line pairs a note is rewritten wholesale anyway, so the diff says so instead of grinding. */
const MAX_COMPARED_LINES = 4000;

/**
 * A line diff between two versions of a Note, by longest common subsequence.
 * Notes are small enough text that the exact table beats guessing at
 * patience or histogram shortcuts.
 */
export function diffLines(
  before: string,
  after: string,
): Array<VersionDiffLine> {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > MAX_COMPARED_LINES * MAX_COMPARED_LINES) {
    return [
      ...a.map((text): VersionDiffLine => ({ kind: "removed", text })),
      ...b.map((text): VersionDiffLine => ({ kind: "added", text })),
    ];
  }

  const lineA = (index: number) => a[index] ?? "";
  const lineB = (index: number) => b[index] ?? "";
  /** lengths(i, j) is the LCS length of a[i:] and b[j:], filled bottom-up. */
  const widths = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * widths);
  const at = (row: number, column: number) =>
    lengths[row * widths + column] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * widths + j] =
        lineA(i) === lineB(j)
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  const lines: Array<VersionDiffLine> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (lineA(i) === lineB(j)) {
      lines.push({ kind: "same", text: lineA(i) });
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      lines.push({ kind: "removed", text: lineA(i) });
      i += 1;
    } else {
      lines.push({ kind: "added", text: lineB(j) });
      j += 1;
    }
  }
  while (i < a.length) {
    lines.push({ kind: "removed", text: lineA(i) });
    i += 1;
  }
  while (j < b.length) {
    lines.push({ kind: "added", text: lineB(j) });
    j += 1;
  }
  return lines;
}

/** Collapses runs of untouched lines so a long Note still reads as a diff. */
export function compactDiff(
  lines: Array<VersionDiffLine>,
  context = 3,
): Array<VersionDiffLine | { kind: "gap"; count: number }> {
  const changed = lines.map((line) => line.kind !== "same");
  const keep = lines.map((line, index) => {
    if (line.kind !== "same") return true;
    for (let near = 1; near <= context; near += 1) {
      if (changed[index - near] || changed[index + near]) return true;
    }
    return false;
  });
  const out: Array<VersionDiffLine | { kind: "gap"; count: number }> = [];
  let gap = 0;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (gap) {
        out.push({ kind: "gap", count: gap });
        gap = 0;
      }
      out.push(line);
    } else {
      gap += 1;
    }
  });
  if (gap) out.push({ kind: "gap", count: gap });
  return out;
}
