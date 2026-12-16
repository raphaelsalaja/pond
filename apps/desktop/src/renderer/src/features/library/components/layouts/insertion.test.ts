import { describe, expect, it } from "vitest";
import { insertionAt, staysPut } from "./insertion";
import { packGrid, packJustified, packList, packWaterfall } from "./packing";

const GAP = 16;
/** Three columns of 100 with a gap of 16 between them. */
const WIDTH = 332;
const ids = ["a", "b", "c", "d", "e"];

describe("insertion in rows", () => {
  const { items } = packGrid(ids, WIDTH, 100, GAP, 0);
  const at = (x: number, y: number, complete = true) =>
    insertionAt({ items, layout: "grid", gap: GAP, x, y, complete });

  it("goes before or after the card under the pointer, with the line in the gap", () => {
    expect(at(120, 50)).toEqual({
      target: { id: "b", place: "before" },
      index: 1,
      line: { top: 0, left: 107, width: 2, height: 100 },
    });
    expect(at(210, 50)).toMatchObject({
      target: { id: "b", place: "after" },
      index: 2,
      line: { left: 223 },
    });
  });

  it("goes after the last card from the empty end of its row and from below", () => {
    const last = { target: { id: "e", place: "after" }, index: 5 };
    expect(at(320, 200)).toMatchObject(last);
    expect(at(10, 600)).toMatchObject(last);
  });

  it("has nowhere to go above the cards or where Saves haven't loaded", () => {
    expect(at(50, -30)).toBeNull();
    expect(at(50, 600, false)).toBeNull();
    expect(at(320, 200, false)).toMatchObject({ index: 5 });
  });
});

it("follows the rows of a justified layout", () => {
  const { items } = packJustified(
    ids.map((id) => ({ id, aspect: 1.5 })),
    WIDTH,
    100,
    GAP,
    0,
  );
  const [first] = items;
  const next = items.find((item) => item.top > 0);
  if (!first || !next) throw new Error("Expected two rows");
  expect(
    insertionAt({
      items,
      layout: "justified",
      gap: GAP,
      x: 1,
      y: next.top + 1,
      complete: true,
    }),
  ).toMatchObject({ target: { id: next.id, place: "before" } });
});

it("goes above or below a list row, with a line across it", () => {
  const { items } = packList(ids, WIDTH, 64, 48);
  const at = (y: number) =>
    insertionAt({ items, layout: "list", gap: GAP, x: 5, y, complete: true });
  expect(at(70)).toEqual({
    target: { id: "b", place: "before" },
    index: 1,
    line: { top: 63, left: 0, width: WIDTH, height: 2 },
  });
  expect(at(120)).toMatchObject({
    target: { id: "b", place: "after" },
    line: { top: 127 },
  });
});

it("stays in the waterfall column under the pointer", () => {
  const { items } = packWaterfall(
    [
      { id: "tall", aspect: 0.25 },
      { id: "top", aspect: 1 },
      { id: "below", aspect: 1 },
    ],
    216,
    100,
    GAP,
    0,
  );
  /** Between the two short cards, level with the tall one beside them. */
  expect(
    insertionAt({
      items,
      layout: "waterfall",
      gap: GAP,
      x: 130,
      y: 110,
      complete: true,
    }),
  ).toMatchObject({ target: { id: "below", place: "before" } });
});

it("knows when a drop would leave every card where it is", () => {
  const { items } = packGrid(ids, WIDTH, 100, GAP, 0);
  const stays = (moving: Array<string>, index: number) =>
    staysPut(items, new Set(moving), index);
  expect(stays(["b"], 1)).toBe(true);
  expect(stays(["b"], 2)).toBe(true);
  expect(stays(["b"], 3)).toBe(false);
  expect(stays(["b", "c"], 2)).toBe(true);
  /** Dropping a scattered selection on itself still gathers it. */
  expect(stays(["a", "c"], 1)).toBe(false);
  /** A Save that hasn't loaded is coming from further down. */
  expect(stays(["b", "unloaded"], 1)).toBe(false);
});
