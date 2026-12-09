import { describe, expect, it } from "vitest";
import { CARD } from "./cards";
import { alignGroups, zoomsIn } from "./groups";
import type { GroupAlignment } from "./groups";
import type { Grouping } from "./lenses";

/** Cards 0–59 in three groups of 30, 20 and 10, named so Title order differs from Size order. */
function grouping(): Grouping {
  const group = Int32Array.from({ length: 60 }, (_, card) =>
    card < 30 ? 0 : card < 50 ? 1 : 2,
  );
  return {
    group,
    groups: [
      { label: "Orange", count: 30 },
      { label: "Blue", count: 20 },
      { label: "Green", count: 10 },
    ],
  };
}

const sequence = Int32Array.from({ length: 60 }, (_, card) => card);

function options(align: GroupAlignment) {
  return {
    figure: "circle" as const,
    spacing: 0.25,
    align,
    order: "size" as const,
    gap: 1,
  };
}

function overlaps(
  a: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number },
): boolean {
  return (
    a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
  );
}

describe("alignGroups", () => {
  for (const align of ["rings", "grid", "horizontal", "vertical"] as const) {
    it(`keeps every card inside its own group's box, and boxes apart, set out as ${align}`, () => {
      const { places, boxes } = alignGroups(
        grouping(),
        sequence,
        options(align),
      );
      expect(boxes.map((box) => box.label)).toEqual([
        "Orange",
        "Blue",
        "Green",
      ]);
      const labels = ["Orange", "Blue", "Green"];
      const outside = Array.from({ length: 60 }, (_, card) => card).filter(
        (card) => {
          const box = boxes.find(
            (entry) => entry.label === labels[grouping().group[card] ?? 0],
          );
          const left = places.left[card] ?? 0;
          const top = places.top[card] ?? 0;
          return (
            !box ||
            left < box.minX - 0.01 ||
            top < box.minY - 0.01 ||
            left + CARD > box.maxX + 0.01 ||
            top + CARD > box.maxY + 0.01
          );
        },
      );
      expect(outside).toEqual([]);
      const clashes = boxes.flatMap((a) =>
        boxes
          .filter((b) => a !== b && overlaps(a, b))
          .map((b) => `${a.label}/${b.label}`),
      );
      expect(clashes).toEqual([]);
    });
  }

  it("lays a row left to right and a column top to bottom, largest first", () => {
    const row = alignGroups(grouping(), sequence, options("horizontal")).boxes;
    expect(row.map((box) => box.minX)).toEqual(
      row.map((box) => box.minX).toSorted((a, b) => a - b),
    );
    const column = alignGroups(grouping(), sequence, options("vertical")).boxes;
    expect(column.map((box) => box.minY)).toEqual(
      column.map((box) => box.minY).toSorted((a, b) => a - b),
    );
  });

  it("orders groups by name with Title", () => {
    const { boxes } = alignGroups(grouping(), sequence, {
      ...options("horizontal"),
      order: "title",
    });
    expect(boxes.map((box) => box.label)).toEqual(["Blue", "Green", "Orange"]);
  });

  it("sets groups further apart with more spacing", () => {
    const near = alignGroups(grouping(), sequence, options("horizontal")).boxes;
    const far = alignGroups(grouping(), sequence, {
      ...options("horizontal"),
      gap: 2,
    }).boxes;
    const span = (boxes: typeof near) =>
      Math.max(...boxes.map((box) => box.maxX)) -
      Math.min(...boxes.map((box) => box.minX));
    expect(span(far)).toBeGreaterThan(span(near));
  });

  it("leaves empty groups out", () => {
    const { boxes } = alignGroups(
      {
        group: Int32Array.of(0, 0),
        groups: [
          { label: "Full", count: 2 },
          { label: "Empty", count: 0 },
        ],
      },
      Int32Array.of(0, 1),
      options("grid"),
    );
    expect(boxes.map((box) => box.label)).toEqual(["Full"]);
  });
});

describe("zoomsIn", () => {
  it("zooms in to a group well inside the view, and not to one that fills it", () => {
    expect(zoomsIn({ width: 200, height: 150 }, 1000, 800)).toBe(true);
    expect(zoomsIn({ width: 900, height: 300 }, 1000, 800)).toBe(false);
  });
});
