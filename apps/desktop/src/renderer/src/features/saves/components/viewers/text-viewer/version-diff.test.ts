import { describe, expect, it } from "vitest";
import { compactDiff, diffLines } from "./version-diff";

describe("diffLines", () => {
  it("marks every line the same when nothing changed", () => {
    expect(diffLines("one\ntwo", "one\ntwo")).toEqual([
      { kind: "same", text: "one" },
      { kind: "same", text: "two" },
    ]);
  });

  it("marks added and removed lines around what stayed", () => {
    expect(diffLines("one\ntwo\nthree", "one\nTWO\nthree")).toEqual([
      { kind: "same", text: "one" },
      { kind: "removed", text: "two" },
      { kind: "added", text: "TWO" },
      { kind: "same", text: "three" },
    ]);
  });

  it("marks lines only the new text has as added", () => {
    expect(diffLines("one", "one\ntwo")).toEqual([
      { kind: "same", text: "one" },
      { kind: "added", text: "two" },
    ]);
  });

  it("marks lines only the old text had as removed", () => {
    expect(diffLines("one\ntwo", "one")).toEqual([
      { kind: "same", text: "one" },
      { kind: "removed", text: "two" },
    ]);
  });

  it("keeps repeated lines in order instead of doubling them", () => {
    expect(diffLines("a\nx\na", "a\na")).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "x" },
      { kind: "same", text: "a" },
    ]);
  });

  it("handles empty texts", () => {
    expect(diffLines("", "")).toEqual([{ kind: "same", text: "" }]);
    expect(diffLines("one\n", "")).toEqual([
      { kind: "removed", text: "one" },
      { kind: "same", text: "" },
    ]);
  });
});

describe("compactDiff", () => {
  it("collapses long runs of untouched lines into gaps", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = before.replace("line 10", "LINE 10");
    const compacted = compactDiff(diffLines(before, after));
    expect(compacted).toEqual([
      { kind: "gap", count: 7 },
      { kind: "same", text: "line 7" },
      { kind: "same", text: "line 8" },
      { kind: "same", text: "line 9" },
      { kind: "removed", text: "line 10" },
      { kind: "added", text: "LINE 10" },
      { kind: "same", text: "line 11" },
      { kind: "same", text: "line 12" },
      { kind: "same", text: "line 13" },
      { kind: "gap", count: 6 },
    ]);
  });

  it("keeps every line when nothing is untouched", () => {
    const compacted = compactDiff(diffLines("one", "two"));
    expect(compacted).toEqual([
      { kind: "removed", text: "one" },
      { kind: "added", text: "two" },
    ]);
  });
});
