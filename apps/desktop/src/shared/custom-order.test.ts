import { describe, expect, it } from "vitest";
import {
  appendedPositions,
  customOrder,
  folderPositions,
  hasCustomOrder,
  movedPositions,
} from "./custom-order";

const ids = (count: number) =>
  Array.from({ length: count }, (_, index) => `save-${index}`);

describe("Custom Order", () => {
  it("keeps the order of a list from before keys, however long", () => {
    const list = ids(5000).reverse();
    expect(customOrder({ manualOrder: list, positions: {} })).toEqual(list);
    expect(customOrder({ manualOrder: list })).toEqual(list);
    expect(folderPositions({ manualOrder: list })).toEqual(
      folderPositions({ manualOrder: list }),
    );
  });

  it("lets a key a move gave win over the list", () => {
    const view = {
      manualOrder: ["a", "b", "c"],
      positions: { c: "01", z: "zz" },
    };
    expect(customOrder(view)).toEqual(["c", "a", "b", "z"]);
  });

  it("drops keys that aren't keys", () => {
    expect(customOrder({ positions: { a: "V", b: "", c: "V0" } })).toEqual([
      "a",
    ]);
  });

  it("knows when a Folder has an order", () => {
    expect(hasCustomOrder(undefined)).toBe(false);
    expect(hasCustomOrder({ manualOrder: [], positions: {} })).toBe(false);
    expect(hasCustomOrder({ manualOrder: ["a"] })).toBe(true);
    expect(hasCustomOrder({ positions: { a: "V" } })).toBe(true);
  });

  it("places new Saves after the last one, once", () => {
    const added = appendedPositions({ a: "V", b: "k" }, ["c", "a", "d", "c"]);
    expect(Object.keys(added)).toEqual(["c", "d"]);
    expect("k" < added.c! && added.c! < added.d!).toBe(true);
  });

  it("gives keys only to moved Saves and to unplaced Saves now before a placed one", () => {
    const positions = { a: "1", b: "2", c: "3" };
    expect(
      Object.keys(
        movedPositions(positions, ["b", "a", "c", "x", "y"], new Set(["b"])),
      ),
    ).toEqual(["b"]);
    const changed = movedPositions(
      positions,
      ["b", "c", "x", "a", "y"],
      new Set(["a"]),
    );
    expect(Object.keys(changed)).toEqual(["x", "a"]);
    const after = { ...positions, ...changed };
    expect(customOrder({ positions: after })).toEqual(["b", "c", "x", "a"]);
  });

  it("makes room between neighbors that share a key", () => {
    const positions = { a: "1", b: "V", c: "V", d: "z" };
    const changed = movedPositions(
      positions,
      ["a", "b", "d", "c"],
      new Set(["d"]),
    );
    expect(Object.keys(changed).sort()).toEqual(["b", "c", "d"]);
    expect(customOrder({ positions: { ...positions, ...changed } })).toEqual([
      "a",
      "b",
      "d",
      "c",
    ]);
  });
});
