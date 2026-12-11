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
