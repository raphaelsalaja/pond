import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, retainFish, selectFish } from "./selection";

const rows = ["a", "b", "c", "d", "e"];
const plain = { toggle: false, range: false };
const shift = { toggle: false, range: true };
const mod = { toggle: true, range: false };

describe("selectFish", () => {
  it("clears the selection and sets the anchor on a plain click", () => {
    const state = { ids: ["a", "b"], anchor: "a" };
    expect(selectFish(state, "d", plain, rows, "a")).toEqual({
      ids: [],
      anchor: "d",
    });
  });

  it("selects a range from the open fish when nothing is anchored", () => {
    expect(selectFish(EMPTY_SELECTION, "d", shift, rows, "b")).toEqual({
      ids: ["b", "c", "d"],
      anchor: "b",
    });
  });

  it("selects a range upward from the anchor and keeps the anchor", () => {
    const state = { ids: [], anchor: "d" };
    const next = selectFish(state, "b", shift, rows, null);
    expect(next).toEqual({ ids: ["b", "c", "d"], anchor: "d" });
    expect(selectFish(next, "e", shift, rows, null)).toEqual({
      ids: ["d", "e"],
      anchor: "d",
    });
  });

  it("toggles one row, starting from the open fish", () => {
    const added = selectFish(EMPTY_SELECTION, "d", mod, rows, "b");
    expect(added).toEqual({ ids: ["b", "d"], anchor: "d" });
    expect(selectFish(added, "b", mod, rows, "b")).toEqual({
      ids: ["d"],
      anchor: "b",
    });
  });

  it("adds a range to the selection with Shift and the modifier", () => {
    const state = { ids: ["a"], anchor: "c" };
    expect(
      selectFish(state, "d", { toggle: true, range: true }, rows, null),
    ).toEqual({ ids: ["a", "c", "d"], anchor: "c" });
  });

  it("ignores an open fish that isn't a row, such as a pinned one", () => {
    expect(selectFish(EMPTY_SELECTION, "c", mod, rows, "pinned")).toEqual({
      ids: ["c"],
      anchor: "c",
    });
  });
});

describe("retainFish", () => {
  it("drops rows that left the list", () => {
    const state = { ids: ["a", "b", "c"], anchor: "b" };
    expect(retainFish(state, ["a", "c"])).toEqual({
      ids: ["a", "c"],
      anchor: null,
    });
  });

  it("keeps the same state when nothing left", () => {
    const state = { ids: ["a"], anchor: "a" };
    expect(retainFish(state, rows)).toBe(state);
  });
});
