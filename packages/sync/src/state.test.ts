import { describe, expect, it } from "vitest";
import type { Entry } from "./protocol";
import { addEntry, commonAncestor, createMemoryStateStore } from "./state";

function entry(
  device: string,
  counter: number,
  basedOn: Array<[string, number]>,
): Entry {
  return {
    path: "items/a.info/info.json",
    version: { device, counter },
    basedOn: basedOn.map(([d, c]) => ({ device: d, counter: c })),
    deleted: false,
    size: 1,
    mtimeMs: counter,
    sha256: `${device}${counter}`,
    chunks: [],
  };
}

describe("addEntry", () => {
  it("moves a single head forward", () => {
    const state = createMemoryStateStore();
    addEntry(state, entry("a", 1, []));
    addEntry(state, entry("a", 2, [["a", 1]]));
    expect(state.getHeads("items/a.info/info.json")).toEqual(["a:2"]);
  });

  it("keeps both heads for edits made at the same time", () => {
    const state = createMemoryStateStore();
    addEntry(state, entry("a", 1, []));
    addEntry(state, entry("a", 2, [["a", 1]]));
    addEntry(state, entry("b", 1, [["a", 1]]));
    expect(state.getHeads("items/a.info/info.json")).toEqual(["a:2", "b:1"]);
    expect(commonAncestor(state, "a:2", "b:1")).toBe("a:1");
  });

  it("collapses heads when an edit was built on all of them", () => {
    const state = createMemoryStateStore();
    addEntry(state, entry("a", 1, []));
    addEntry(state, entry("a", 2, [["a", 1]]));
    addEntry(state, entry("b", 1, [["a", 1]]));
    addEntry(
      state,
      entry("a", 3, [
        ["a", 2],
        ["b", 1],
      ]),
    );
    expect(state.getHeads("items/a.info/info.json")).toEqual(["a:3"]);
  });

  it("ignores an older entry that arrives after the one built on it", () => {
    const state = createMemoryStateStore();
    addEntry(state, entry("a", 1, []));
    addEntry(state, entry("b", 1, [["a", 2]]));
    addEntry(state, entry("a", 2, [["a", 1]]));
    expect(state.getHeads("items/a.info/info.json")).toEqual(["b:1"]);
  });
});
