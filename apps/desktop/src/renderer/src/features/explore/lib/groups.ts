import { CARD } from "./cards";
import { figurePoints, pitchFor } from "./figures";
import type { ExploreFigure, FigurePoints, Silhouette } from "./figures";
import type { Grouping } from "./lenses";
import type { ExploreArrangement } from "./scene";

/** How Many Groups sets its groups out: rings round the largest, a grid, a row or a column. */
export type GroupAlignment = "rings" | "grid" | "horizontal" | "vertical";

/** Which group comes first: the largest, or the first by name. */
export type GroupOrder = "size" | "title";

/** The Align Groups spacing: a multiple of the usual gap between groups. */
export const GROUP_SPACING = { min: 0.25, max: 8, initial: 1 } as const;

export interface GroupOptions {
  figure: ExploreFigure;
  /** The silhouette a custom figure fills. */
  drawn?: Silhouette | null;
  spacing: number;
  align: GroupAlignment;
  order: GroupOrder;
  /** A `GROUP_SPACING` multiple. */
  gap: number;
}

/** One group's name, size and the world box its cards fill. */
export interface GroupBox {
  label: string;
  count: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface AlignedGroups {
  places: ExploreArrangement;
  /** Per group with any cards, in the order they were set out. */
  boxes: Array<GroupBox>;
}

/** Empty space between groups, in card pitches. */
const GAP_PITCHES = 6;
/** Groups on the first ring round the largest; each ring out holds this many more. */
const RING_STEP = 6;

interface Block {
  group: number;
  cards: Array<number>;
  /** The figure's card centres round its own middle, and the box they fill. */
  points: FigurePoints;
  minX: number;
  minY: number;
  width: number;
  height: number;
  x: number;
  y: number;
}

/** Centres blocks of the given sizes one after another along an axis, `gap` apart, the run centred on 0. */
function run(lengths: ReadonlyArray<number>, gap: number): Array<number> {
  const total =
    lengths.reduce((sum, length) => sum + length, 0) +
    gap * Math.max(0, lengths.length - 1);
  const centres: Array<number> = [];
  let at = -total / 2;
  for (const length of lengths) {
    centres.push(at + length / 2);
    at += length + gap;
  }
  return centres;
}

function place(blocks: Array<Block>, align: GroupAlignment, gap: number): void {
  if (align === "horizontal") {
    const xs = run(
      blocks.map((block) => block.width),
      gap,
    );
    for (const [i, block] of blocks.entries()) block.x = xs[i] ?? 0;
    return;
  }
  if (align === "vertical") {
    const ys = run(
      blocks.map((block) => block.height),
      gap,
    );
    for (const [i, block] of blocks.entries()) block.y = ys[i] ?? 0;
    return;
  }
  if (align === "grid") {
    const across = Math.ceil(Math.sqrt(blocks.length));
    const widths: Array<number> = [];
    const heights: Array<number> = [];
    for (const [i, block] of blocks.entries()) {
      const col = i % across;
      const row = Math.floor(i / across);
      widths[col] = Math.max(widths[col] ?? 0, block.width);
      heights[row] = Math.max(heights[row] ?? 0, block.height);
    }
    const xs = run(widths, gap);
    const ys = run(heights, gap);
    for (const [i, block] of blocks.entries()) {
      block.x = xs[i % across] ?? 0;
      block.y = ys[Math.floor(i / across)] ?? 0;
    }
    return;
  }
  /** Rings: the largest group in the middle, then rings of 6, 12, 18… round it, each clear of the last. */
  const reach = (block: Block) => Math.hypot(block.width, block.height) / 2;
  const [first, ...rest] = blocks;
  if (!first) return;
  let radius = 0;
  let previous = reach(first);
  let next = 0;
  for (let ring = 1; next < rest.length; ring++) {
    const members = rest.slice(next, next + ring * RING_STEP);
    const widest = Math.max(...members.map(reach));
    const around =
      members.reduce((sum, block) => sum + reach(block) * 2 + gap, 0) /
      (Math.PI * 2);
    radius = Math.max(radius + previous + widest + gap, around);
    for (const [i, block] of members.entries()) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * i) / members.length;
      block.x = Math.cos(angle) * radius;
      block.y = Math.sin(angle) * radius;
    }
    next += members.length;
    previous = widest;
  }
}

/**
 * Sets each group out as its own figure, in `sequence`'s order so similar Saves sit together inside it, and aligns the
 * groups largest or first by name first.
 */
export function alignGroups(
  grouping: Grouping,
  sequence: Int32Array,
  { figure, drawn = null, spacing, align, order: by, gap }: GroupOptions,
): AlignedGroups {
  const count = grouping.group.length;
  const pitch = pitchFor(spacing);
  const members = grouping.groups.map(() => new Array<number>());
  for (const card of sequence) members[grouping.group[card] ?? 0]?.push(card);
  const blocks: Array<Block> = members.map((cards, group) => {
    const points = figurePoints(figure, cards.length, spacing, drawn);
    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    for (let i = 0; i < cards.length; i++) {
      minX = Math.min(minX, points.x[i] ?? 0);
      minY = Math.min(minY, points.y[i] ?? 0);
      maxX = Math.max(maxX, points.x[i] ?? 0);
      maxY = Math.max(maxY, points.y[i] ?? 0);
    }
    return {
      group,
      cards,
      points,
      minX: minX - CARD / 2,
      minY: minY - CARD / 2,
      width: maxX - minX + CARD,
      height: maxY - minY + CARD,
      x: 0,
      y: 0,
    };
  });
  const label = (block: Block) => grouping.groups[block.group]?.label ?? "";
  const order = blocks
    .filter((block) => block.cards.length > 0)
    .toSorted((a, b) =>
      by === "title"
        ? label(a).localeCompare(label(b)) || a.group - b.group
        : b.cards.length - a.cards.length || a.group - b.group,
    );
  place(order, align, GAP_PITCHES * pitch * gap);

  const left = new Float32Array(count);
  const top = new Float32Array(count);
  const boxes = order.map((block) => {
    const minX = block.x - block.width / 2;
    const minY = block.y - block.height / 2;
    /** The figure's own box sits centred on the block's place. */
    const dx = minX - block.minX;
    const dy = minY - block.minY;
    for (const [slot, card] of block.cards.entries()) {
      left[card] = dx + (block.points.x[slot] ?? 0) - CARD / 2;
      top[card] = dy + (block.points.y[slot] ?? 0) - CARD / 2;
    }
    const group = grouping.groups[block.group];
    return {
      label: group?.label ?? "",
      count: block.cards.length,
      minX,
      minY,
      maxX: minX + block.width,
      maxY: minY + block.height,
    };
  });
  return { places: { left, top }, boxes };
}

/** A group's share of the view under which a click zooms in to it rather than opening the card under the pointer. */
const ZOOM_IN_BELOW = 0.6;

/** Whether a group drawn at `rect` in a `width` × `height` view is small enough that a click on it zooms in. */
export function zoomsIn(
  rect: { width: number; height: number },
  width: number,
  height: number,
): boolean {
  return (
    rect.width < width * ZOOM_IN_BELOW && rect.height < height * ZOOM_IN_BELOW
  );
}
