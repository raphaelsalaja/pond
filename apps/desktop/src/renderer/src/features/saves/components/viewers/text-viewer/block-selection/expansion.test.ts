import { describe, expect, it } from "vitest";
import { expandCanonicalBlockSelection } from "./expansion";

const BLOCKS = ["first", "second", "third", "fourth"];

describe("canonical block selection expansion", () => {
  it("expands downward from a single block", () => {
    const next = expandCanonicalBlockSelection(BLOCKS, ["second"], 1, null);
    expect(next).toEqual({
      keys: ["second", "third"],
      range: { anchorKey: "second", focusKey: "third" },
      changed: true,
      reason: "changed",
    });
  });

  it("contracts on direction reversal, then expands past the anchor", () => {
    const expanded = expandCanonicalBlockSelection(BLOCKS, ["second"], 1, null);
    const contracted = expandCanonicalBlockSelection(
      BLOCKS,
      expanded.keys,
      -1,
      expanded.range,
    );
    expect(contracted).toEqual({
      keys: ["second"],
      range: { anchorKey: "second", focusKey: "second" },
      changed: true,
      reason: "changed",
    });
    const reversed = expandCanonicalBlockSelection(
      BLOCKS,
      contracted.keys,
      -1,
      contracted.range,
    );
    expect(reversed).toEqual({
      keys: ["first", "second"],
      range: { anchorKey: "second", focusKey: "first" },
      changed: true,
      reason: "changed",
    });
  });

  it("uses the pressed direction for an existing contiguous selection", () => {
    expect(
      expandCanonicalBlockSelection(BLOCKS, ["second", "third"], 1, null).keys,
    ).toEqual(["second", "third", "fourth"]);
    expect(
      expandCanonicalBlockSelection(BLOCKS, ["second", "third"], -1, null).keys,
    ).toEqual(["first", "second", "third"]);
  });

  it("no-ops at the first and last document blocks", () => {
    const first = expandCanonicalBlockSelection(BLOCKS, ["first"], -1, null);
    expect(first).toEqual({
      keys: ["first"],
      range: { anchorKey: "first", focusKey: "first" },
      changed: false,
      reason: "boundary",
    });
    const last = expandCanonicalBlockSelection(BLOCKS, ["fourth"], 1, null);
    expect(last).toEqual({
      keys: ["fourth"],
      range: { anchorKey: "fourth", focusKey: "fourth" },
      changed: false,
      reason: "boundary",
    });
  });

  it("no-ops for non-contiguous selections", () => {
    const next = expandCanonicalBlockSelection(
      BLOCKS,
      ["first", "third"],
      1,
      null,
    );
    expect(next).toEqual({
      keys: ["first", "third"],
      range: null,
      changed: false,
      reason: "non-contiguous",
    });
  });
});
