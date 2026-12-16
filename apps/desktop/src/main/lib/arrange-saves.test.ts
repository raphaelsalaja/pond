import { describe, expect, it } from "vitest";
import { arrangeSaves } from "./arrange-saves";

const contents = ["a", "b", "c", "d"];
const order = ["a", "b", "c", "d"];

const step = (moving: Array<string>, target: "earlier" | "later") =>
  arrangeSaves({
    order: ["a", "b", "hidden", "c", "d"],
    contents,
    moving,
    target,
  });

describe("arranging Saves", () => {
  it("places a Save before or after another", () => {
    expect(
      arrangeSaves({
        order,
        contents,
        moving: ["d"],
        target: { id: "b", place: "before" },
      }),
    ).toEqual(["a", "d", "b", "c"]);
    expect(
      arrangeSaves({
        order,
        contents,
        moving: ["a"],
        target: { id: "c", place: "after" },
      }),
    ).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a selection as one block in its current order, not in click order", () => {
    expect(
      arrangeSaves({
        order,
        contents,
        moving: ["d", "a"],
        target: { id: "c", place: "before" },
      }),
    ).toEqual(["b", "a", "d", "c"]);
  });

  it("gathers a selection around a target that is part of it", () => {
    expect(
      arrangeSaves({
        order,
        contents,
        moving: ["a", "c"],
        target: { id: "c", place: "before" },
      }),
    ).toEqual(["b", "a", "c", "d"]);
  });

  it("moves to either end", () => {
    expect(
      arrangeSaves({ order, contents, moving: ["c"], target: "start" }),
    ).toEqual(["c", "a", "b", "d"]);
    expect(
      arrangeSaves({ order, contents, moving: ["b"], target: "end" }),
    ).toEqual(["a", "c", "d", "b"]);
  });

  it("puts Saves without a place after the arranged ones", () => {
    expect(
      arrangeSaves({
        order: ["c", "a"],
        contents: ["a", "b", "c", "d"],
        moving: ["a"],
        target: "start",
      }),
    ).toEqual(["a", "c", "b", "d"]);
  });

  it("keeps the place of Saves this Folder isn't showing", () => {
    expect(
      arrangeSaves({
        order: ["a", "locked", "b", "c"],
        contents: ["a", "b", "c"],
        moving: ["c"],
        target: { id: "a", place: "before" },
      }),
    ).toEqual(["c", "a", "locked", "b"]);
  });

  it("ignores Saves from elsewhere and refuses a target from elsewhere", () => {
    expect(
      arrangeSaves({ order, contents, moving: ["x"], target: "start" }),
    ).toEqual(order);
    expect(
      arrangeSaves({
        order,
        contents,
        moving: ["a"],
        target: { id: "x", place: "before" },
      }),
    ).toBeNull();
  });

  it("steps past one Save at a time, as the Folder shows them", () => {
    expect(step(["c"], "earlier")).toEqual(["a", "c", "b", "hidden", "d"]);
    expect(step(["b"], "later")).toEqual(["a", "hidden", "c", "b", "d"]);
    expect(step(["b", "d"], "earlier")).toEqual(["b", "d", "a", "hidden", "c"]);
    expect(step(["a"], "earlier")).toEqual(["a", "b", "hidden", "c", "d"]);
    expect(step(["d"], "later")).toEqual(["a", "b", "hidden", "c", "d"]);
  });
});
