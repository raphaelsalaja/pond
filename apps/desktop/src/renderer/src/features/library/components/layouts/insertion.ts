import type { GridLayout } from "./grid";
import type { CardLayoutItem } from "./packing";

const LINE_WIDTH = 2;
/** How far above the first card a drop still counts, so Pinned and subfolder cards above it don't. */
const ABOVE = 8;

export interface Insertion {
  target: { id: string; place: "before" | "after" };
  /** Where the Saves would land among the cards, from 0 to the number of cards. */
  index: number;
  line: { top: number; left: number; width: number; height: number };
}

const outside = (value: number, start: number, size: number) =>
  Math.max(start - value, 0, value - start - size);

/** Cards in a row share a height, so the row comes first; waterfall columns don't line up, so the closest card does. */
function distances(item: CardLayoutItem, x: number, y: number, rows: boolean) {
  const across = outside(x, item.left, item.width);
  const down = outside(y, item.top, item.height);
  return rows ? [down, across] : [Math.hypot(across, down), 0];
}

function nearest(
  items: ReadonlyArray<CardLayoutItem>,
  x: number,
  y: number,
  rows: boolean,
): number {
  let best = 0;
  let first = Number.POSITIVE_INFINITY;
  let second = Number.POSITIVE_INFINITY;
  for (const [index, item] of items.entries()) {
    const [a = 0, b = 0] = distances(item, x, y, rows);
    if (a < first || (a === first && b < second)) {
      best = index;
      first = a;
      second = b;
    }
  }
  return best;
}

/** Finds the gap between cards that Saves dropped at this point would go into, or null where they can't go. */
export function insertionAt({
  items,
  layout,
  gap,
  x,
  y,
  complete,
}: {
  items: ReadonlyArray<CardLayoutItem>;
  layout: GridLayout;
  gap: number;
  x: number;
  y: number;
  /** False while Saves below these haven't loaded, so there is no telling what a drop there would land beside. */
  complete: boolean;
}): Insertion | null {
  const start = items[0];
  if (!start || y < start.top - ABOVE) return null;
  const end = Math.max(
    ...items.slice(-50).map((item) => item.top + item.height),
  );
  const below = y > end + gap;
  if (below && !complete) return null;
  const list = layout === "list";
  const at = below
    ? items.length - 1
    : nearest(items, x, y, layout !== "waterfall");
  const item = items[at];
  if (!item) return null;
  const after =
    below ||
    (list ? y > item.top + item.height / 2 : x > item.left + item.width / 2);
  const spacing = list ? 0 : gap;
  const edge = after ? spacing / 2 : -spacing / 2;
  return {
    target: { id: item.id, place: after ? "after" : "before" },
    index: after ? at + 1 : at,
    line: list
      ? {
          top: item.top + (after ? item.height : 0) - LINE_WIDTH / 2,
          left: item.left,
          width: item.width,
          height: LINE_WIDTH,
        }
      : {
          top: item.top,
          left: item.left + (after ? item.width : 0) + edge - LINE_WIDTH / 2,
          width: LINE_WIDTH,
          height: item.height,
        },
  };
}

/** Whether dropping there leaves every card where it is. */
export function staysPut(
  items: ReadonlyArray<CardLayoutItem>,
  moving: ReadonlySet<string>,
  index: number,
): boolean {
  const at = items.flatMap((item, i) => (moving.has(item.id) ? [i] : []));
  const first = at[0];
  const last = at.at(-1);
  return (
    first !== undefined &&
    last !== undefined &&
    at.length === moving.size &&
    last - first === at.length - 1 &&
    index >= first &&
    index <= last + 1
  );
}
