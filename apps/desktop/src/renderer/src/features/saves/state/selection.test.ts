import { afterEach, describe, expect, it } from "vitest";
import { selection } from "./selection";

afterEach(() => selection.clear());

describe("selection.set", () => {
  it("keeps the same snapshot when the ids are unchanged", () => {
    selection.set(["a", "b"]);
    const before = selection.snapshot();
    selection.set(["b", "a"]);
    expect(selection.snapshot()).toBe(before);
  });

  it("replaces the snapshot when the ids change", () => {
    selection.set(["a", "b"]);
    selection.set(["a", "c"]);
    expect(selection.snapshot()).toEqual(["a", "c"]);
  });
});

function showAlone(id: string) {
  selection.set(["a", "b", "c"]);
  selection.setGroup(selection.snapshot());
  selection.set([id]);
  selection.setCursor(id);
}

describe("selection group", () => {
  it("keeps the group while one of its Saves is selected alone", () => {
    showAlone("b");
    expect(selection.getGroup()).toEqual(["a", "b", "c"]);
    selection.set(["c"]);
    expect(selection.getGroup()).toEqual(["a", "b", "c"]);
  });

  it.each([
    ["another Save", ["z"]],
    ["several Saves", ["a", "b"]],
    ["nothing", []],
  ])("drops the group when the selection becomes %s", (_, ids) => {
    showAlone("b");
    selection.set(ids);
    expect(selection.getGroup()).toEqual([]);
  });

  it.each([
    ["b", "c"],
    ["c", "b"],
  ])("moves on from %s to %s when it goes away", (gone, next) => {
    showAlone(gone);
    selection.remove(new Set([gone]));
    expect(selection.snapshot()).toEqual([next]);
    expect(selection.getCursor()).toBe(next);
    expect(selection.getGroup()).not.toContain(gone);
  });

  it("selects nothing once the whole group goes away", () => {
    showAlone("b");
    selection.remove(new Set(["a", "b", "c"]));
    expect(selection.snapshot()).toEqual([]);
    expect(selection.getCursor()).toBeNull();
  });
});
