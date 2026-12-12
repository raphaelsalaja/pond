import type { ExploreLayout } from "@shared/explore-layout";
import { describe, expect, it } from "vitest";
import { provisional, reconcile } from "./reconcile";

function layout(
  cells: Record<string, [number, number]>,
  { version = "v1", arranging = false, placing = false } = {},
): ExploreLayout {
  const ids = Object.keys(cells);
  return {
    scope: "library",
    version,
    ids,
    cols: Int32Array.from(ids.map((id) => cells[id]?.[0] ?? 0)),
    rows: Int32Array.from(ids.map((id) => cells[id]?.[1] ?? 0)),
    aspects: new Float32Array(ids.length),
    colors: new Int32Array(ids.length).fill(-1),
    waiting: 0,
    arranging,
    placing,
  };
}

describe("reconcile", () => {
  it("keeps the scene when the same cards sit in the same cells", () => {
    const drawn = layout({ a: [0, 0], b: [1, 0] });
    expect(reconcile(drawn, layout({ a: [0, 0], b: [1, 0] }))).toBe("same");
  });

  it("keeps the camera when Saves only arrived or left", () => {
    const drawn = layout({ a: [0, 0], b: [1, 0] });
    expect(reconcile(drawn, layout({ a: [0, 0], c: [0, 1] }))).toBe("stay");
  });

  it("shows all of the map when a card moved", () => {
    const drawn = layout({ a: [0, 0], b: [1, 0] });
    expect(reconcile(drawn, layout({ a: [0, 0], b: [2, 2] }))).toBe("fit");
  });

  it("shows all of a map laid out for another embedding model", () => {
    const drawn = layout({ a: [0, 0] });
    expect(reconcile(drawn, layout({ a: [0, 0] }, { version: "v2" }))).toBe(
      "fit",
    );
  });

  it("corrects a placing map in place when only its arrivals took real cells", () => {
    /** The cached map, then the quick answer with an arrival standing in the spiral, then the settled correction. */
    const cached = layout({ a: [0, 0], b: [1, 0] });
    const placing = layout(
      { a: [0, 0], b: [1, 0], c: [5, 5] },
      { placing: true },
    );
    const settled = layout({ a: [0, 0], b: [1, 0], c: [2, 0] });
    expect(reconcile(placing, settled, cached)).toBe("stay");
    /** Measured from the placing map alone, the arrival leaving its stand-in cell reads as a move. */
    expect(reconcile(placing, settled)).toBe("fit");
  });

  it("still shows all of a placing map's correction when a card already on it moved", () => {
    const cached = layout({ a: [0, 0], b: [1, 0] });
    const placing = layout(
      { a: [0, 0], b: [1, 0], c: [5, 5] },
      { placing: true },
    );
    const settled = layout({ a: [0, 0], b: [3, 3], c: [2, 0] });
    expect(reconcile(placing, settled, cached)).toBe("fit");
  });

  it("adopts a correction that confirms the placing map as drawn", () => {
    const placing = layout({ a: [0, 0], b: [1, 0] }, { placing: true });
    expect(reconcile(placing, layout({ a: [0, 0], b: [1, 0] }))).toBe("same");
  });
});

describe("provisional", () => {
  it("asks again after a stand-in or a placing answer, and not after a settled one", () => {
    expect(provisional(layout({}, { arranging: true }))).toBe(true);
    expect(provisional(layout({}, { placing: true }))).toBe(true);
    expect(provisional(layout({}))).toBe(false);
  });
});
