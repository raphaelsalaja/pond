import { describe, expect, it } from "vitest";
import { CARD } from "./cards";
import {
  colourGroups,
  colourName,
  groupedSequence,
  pathOrder,
  figureArrangement,
  figurePoints,
} from "./figures";
import type { ExploreFigure } from "./figures";

const FIGURES: ReadonlyArray<ExploreFigure> = ["circle", "ellipse", "square"];

function grid(side: number) {
  const count = side * side;
  return {
    cols: Int32Array.from({ length: count }, (_, i) => i % side),
    rows: Int32Array.from({ length: count }, (_, i) => Math.floor(i / side)),
  };
}

/** The nearest distance between any two points. */
function closest(x: Float32Array, y: Float32Array): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < x.length; i++) {
    for (let j = i + 1; j < x.length; j++) {
      best = Math.min(
        best,
        Math.hypot((x[i] ?? 0) - (x[j] ?? 0), (y[i] ?? 0) - (y[j] ?? 0)),
      );
    }
  }
  return best;
}

describe("pathOrder", () => {
  it("visits every card once", () => {
    const { cols, rows } = grid(8);
    const order = pathOrder(cols, rows);
    expect(new Set(order).size).toBe(64);
  });

  it("steps only between cells that touch on a full grid", () => {
    const { cols, rows } = grid(8);
    const order = pathOrder(cols, rows);
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1] ?? 0;
      const b = order[i] ?? 0;
      const step =
        Math.abs((cols[a] ?? 0) - (cols[b] ?? 0)) +
        Math.abs((rows[a] ?? 0) - (rows[b] ?? 0));
      expect(step).toBe(1);
    }
  });

  it("reads maps whose cells run negative", () => {
    const order = pathOrder(
      Int32Array.from([-3, 0, 2]),
      Int32Array.from([-1, 0, -5]),
    );
    expect([...order].toSorted((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it("has nothing to order on an empty map", () => {
    expect(pathOrder(new Int32Array(0), new Int32Array(0)).length).toBe(0);
  });
});

describe("figurePoints", () => {
  it.each(FIGURES)("keeps cards from covering each other in a %s", (figure) => {
    const { x, y } = figurePoints(figure, 300, 0.25);
    expect(closest(x, y)).toBeGreaterThan(CARD * 0.75);
  });

  it.each(FIGURES)("spreads a %s further apart as spacing grows", (figure) => {
    const reach = (spacing: number) => {
      const { x, y } = figurePoints(figure, 200, spacing);
      return Math.max(
        ...Array.from(x, (value, i) => Math.hypot(value, y[i] ?? 0)),
      );
    };
    expect(reach(1)).toBeGreaterThan(reach(0));
  });

  it("makes the ellipse wider than it is tall", () => {
    const { x, y } = figurePoints("ellipse", 400, 0.25);
    const wide = Math.max(...Array.from(x, Math.abs));
    const tall = Math.max(...Array.from(y, Math.abs));
    expect(wide).toBeGreaterThan(tall * 1.4);
  });

  it("lays the same figure the same way every time", () => {
    expect(figurePoints("circle", 50, 0.5)).toEqual(
      figurePoints("circle", 50, 0.5),
    );
  });
});

describe("figureArrangement", () => {
  it("puts each card's box where its turn in the sequence falls", () => {
    const sequence = Int32Array.from([2, 0, 1]);
    const places = figureArrangement("circle", sequence, 0.25);
    const points = figurePoints("circle", 3, 0.25);
    expect(places.left[2]).toBeCloseTo((points.x[0] ?? 0) - CARD / 2);
    expect(places.top[0]).toBeCloseTo((points.y[1] ?? 0) - CARD / 2);
  });
});

describe("groupedSequence", () => {
  it("runs each group together and keeps the order within it", () => {
    const sequence = Int32Array.from([4, 3, 2, 1, 0]);
    const grouping = {
      group: Int32Array.from([1, 0, 1, 0, 1]),
      groups: [
        { label: "A", count: 2 },
        { label: "B", count: 3 },
      ],
    };
    expect([...groupedSequence(sequence, grouping)]).toEqual([3, 1, 4, 2, 0]);
  });
});

describe("colourName", () => {
  it.each([
    [0xe0_20_20, "Red"],
    [0xf0_90_20, "Orange"],
    [0xf0_e0_30, "Yellow"],
    [0x30_b0_40, "Green"],
    [0x20_60_e0, "Blue"],
    [0x80_30_c0, "Purple"],
    [0xf0_60_b0, "Pink"],
    [0xfa_fa_fa, "White"],
    [0x80_80_80, "Grey"],
    [0x08_08_08, "Black"],
  ])("names 0x%s", (rgb, name) => {
    expect(colourName(rgb)).toBe(name);
  });
});

describe("colourGroups", () => {
  it("orders groups round the wheel, then greys, then cards with no colour", () => {
    const grouping = colourGroups(
      Int32Array.from([0x08_08_08, 0x20_60_e0, -1, 0xe0_20_20, 0x20_60_e0]),
      "No Color",
    );
    expect(grouping.groups).toEqual([
      { label: "Red", count: 1 },
      { label: "Blue", count: 2 },
      { label: "Black", count: 1 },
      { label: "No Color", count: 1 },
    ]);
    expect([...grouping.group]).toEqual([2, 1, 3, 0, 1]);
  });
});

describe("custom figures", () => {
  /** A 32 × 32 mask filled only in its left half. */
  const half = {
    size: 32,
    inside: Uint8Array.from({ length: 32 * 32 }, (_, i) =>
      i % 32 < 16 ? 1 : 0,
    ),
  };

  it("gives every card its own slot inside the silhouette, a pitch apart", () => {
    const { x, y } = figurePoints("custom", 200, 0.25, half);
    expect(x).toHaveLength(200);
    const slots = new Set(
      Array.from(
        x,
        (value, i) => `${Math.round(value)},${Math.round(y[i] ?? 0)}`,
      ),
    );
    expect(slots.size).toBe(200);
    /** Half as wide as it is tall, as the mask's filled half is. */
    const width = Math.max(...x) - Math.min(...x);
    const height = Math.max(...y) - Math.min(...y);
    expect(width / height).toBeGreaterThan(0.35);
    expect(width / height).toBeLessThan(0.65);
  });

  it("falls back to a circle with no silhouette, or an empty one", () => {
    const circle = figurePoints("circle", 50, 0.25);
    expect([...figurePoints("custom", 50, 0.25).x]).toEqual([...circle.x]);
    expect([
      ...figurePoints("custom", 50, 0.25, {
        size: 4,
        inside: new Uint8Array(16),
      }).x,
    ]).toEqual([...circle.x]);
  });
});
