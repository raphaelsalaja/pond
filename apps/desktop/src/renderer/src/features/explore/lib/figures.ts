import { CARD } from "./cards";
import type { Grouping } from "./lenses";
import type { ExploreArrangement } from "./scene";

/** The figures Explore can lay a Library out in; custom fills a drawn or uploaded silhouette. */
export type ExploreFigure = "circle" | "ellipse" | "square" | "custom";

/** A drawn or uploaded figure: a `size` × `size` mask, 1 where cards go. */
export interface Silhouette {
  size: number;
  inside: Uint8Array;
}

/** How far apart cards sit, as a share of a card's length: the Spacing slider's range and where it starts. */
export const SPACING = { min: 0, max: 1, initial: 0.25 } as const;

/** How far a card strays from its slot, as a share of the pitch, so a figure looks scattered by hand, not ruled. */
const SCATTER = 0.1;
/** The ellipse's width over its height. */
const ELLIPSE = 1.8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** World units from one card's centre to the next. */
export function pitchFor(spacing: number): number {
  return CARD * (1 + Math.max(0, spacing));
}

/** Where along a Hilbert curve the point `x`, `y` of an `n` by `n` grid falls; `n` is a power of two. */
function hilbertIndex(n: number, x: number, y: number): number {
  let d = 0;
  let px = x;
  let py = y;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (px & s) > 0 ? 1 : 0;
    const ry = (py & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        px = s - 1 - px;
        py = s - 1 - py;
      }
      [px, py] = [py, px];
    }
  }
  return d;
}

/**
 * The cards in the order a Hilbert curve walks their cells on the map. The map already sets similar Saves side by side,
 * and the curve keeps neighbours in the walk close on the map, so a line of cards in this order drifts from one look to
 * the next rather than jumping.
 */
export function pathOrder(cols: Int32Array, rows: Int32Array): Int32Array {
  const count = cols.length;
  if (count === 0) return new Int32Array(0);
  let minC = Number.POSITIVE_INFINITY;
  let minR = Number.POSITIVE_INFINITY;
  let maxC = Number.NEGATIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  for (let card = 0; card < count; card++) {
    minC = Math.min(minC, cols[card] ?? 0);
    minR = Math.min(minR, rows[card] ?? 0);
    maxC = Math.max(maxC, cols[card] ?? 0);
    maxR = Math.max(maxR, rows[card] ?? 0);
  }
  let n = 1;
  while (n <= Math.max(maxC - minC, maxR - minR)) n *= 2;
  const key = Float64Array.from({ length: count }, (_, card) =>
    hilbertIndex(n, (cols[card] ?? 0) - minC, (rows[card] ?? 0) - minR),
  );
  return Int32Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => (key[a] ?? 0) - (key[b] ?? 0) || a - b,
  );
}

/** Which square ring round the middle a grid cell sits on. */
function ring([gx, gy]: [number, number]): number {
  return Math.max(Math.abs(gx), Math.abs(gy));
}

/** How far round its ring a grid cell sits, clockwise from the top. */
function turn([gx, gy]: [number, number]): number {
  return (Math.atan2(gy, gx) + Math.PI * 2.5) % (Math.PI * 2);
}

/** A repeatable stray in -1 to 1 for slot `i`, so the same Library always scatters the same way. */
function stray(i: number, axis: number): number {
  const s = Math.sin(i * 12.9898 + axis * 78.233) * 43_758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Slot centres in world units. */
export interface FigurePoints {
  x: Float32Array;
  y: Float32Array;
}

/**
 * Fills a silhouette with an even grid of `count` slots, a pitch apart, nearest its middle first; false when it's
 * empty.
 */
function fillSilhouette(
  { size, inside }: Silhouette,
  count: number,
  pitch: number,
  put: (i: number, px: number, py: number) => void,
): boolean {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < size * size; i++) {
    if (!inside[i]) continue;
    area++;
    cx += (i % size) + 0.5;
    cy += Math.floor(i / size) + 0.5;
  }
  if (area === 0) return false;
  cx /= area;
  cy /= area;
  /** Mask px between slots: about one slot for each card, made finer until every card has one. */
  let cell = Math.sqrt(area / Math.max(1, count));
  let slots: Array<[number, number]> = [];
  for (let attempt = 0; attempt < 24; attempt++) {
    slots = [];
    for (let gy = cell / 2; gy < size; gy += cell) {
      for (let gx = cell / 2; gx < size; gx += cell) {
        if (inside[Math.floor(gy) * size + Math.floor(gx)])
          slots.push([gx, gy]);
      }
    }
    if (slots.length >= count) break;
    cell *= slots.length > 0 ? Math.sqrt(slots.length / count) * 0.98 : 0.5;
  }
  slots.sort(
    (a, b) =>
      Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy),
  );
  for (let i = 0; i < count; i++) {
    const [gx, gy] = slots[i] ?? slots.at(-1) ?? [cx, cy];
    put(i, ((gx - cx) / cell) * pitch, ((gy - cy) / cell) * pitch);
  }
  return true;
}

/** Centres for `count` slots of a figure, the first at its middle; custom without a silhouette is a circle. */
export function figurePoints(
  figure: ExploreFigure,
  count: number,
  spacing: number,
  drawn: Silhouette | null = null,
): FigurePoints {
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const pitch = pitchFor(spacing);
  const jitter = pitch * SCATTER;
  const put = (i: number, px: number, py: number) => {
    x[i] = px + stray(i, 0) * jitter;
    y[i] = py + stray(i, 1) * jitter;
  };
  if (
    figure === "custom" &&
    drawn &&
    fillSilhouette(drawn, count, pitch, put)
  ) {
    return { x, y };
  }
  if (figure === "square") {
    /** Ring after ring of a square grid around the middle, each ring walked once round. */
    const side = Math.ceil(Math.sqrt(count)) + 1;
    const cells: Array<[number, number]> = [];
    for (let gy = -side; gy <= side; gy++) {
      for (let gx = -side; gx <= side; gx++) cells.push([gx, gy]);
    }
    cells.sort((a, b) => ring(a) - ring(b) || turn(a) - turn(b));
    for (let i = 0; i < count; i++) {
      const [gx, gy] = cells[i] ?? [0, 0];
      put(i, gx * pitch, gy * pitch);
    }
  } else {
    /**
     * A sunflower's seeds: an even fill of a disc that grows outward one seed at a time. The ellipse squashes a disc
     * sown that much wider, so its seeds end up a pitch apart.
     */
    const stretch = figure === "ellipse" ? Math.sqrt(ELLIPSE) : 1;
    for (let i = 0; i < count; i++) {
      const radius = pitch * stretch * Math.sqrt((i + 0.5) / Math.PI);
      const angle = i * GOLDEN_ANGLE;
      put(
        i,
        radius * Math.cos(angle) * stretch,
        (radius * Math.sin(angle)) / stretch,
      );
    }
  }
  return { x, y };
}

/** Lays `sequence`, card indices in the order they should run, out along a figure: the first at its start. */
export function figureArrangement(
  figure: ExploreFigure,
  sequence: Int32Array,
  spacing: number,
  count: number = sequence.length,
  drawn: Silhouette | null = null,
): ExploreArrangement {
  const points = figurePoints(figure, sequence.length, spacing, drawn);
  const left = new Float32Array(count);
  const top = new Float32Array(count);
  for (const [i, card] of sequence.entries()) {
    left[card] = (points.x[i] ?? 0) - CARD / 2;
    top[card] = (points.y[i] ?? 0) - CARD / 2;
  }
  return { left, top };
}

/** `sequence` regrouped so each group's cards run together, groups in their order, each keeping the order it had. */
export function groupedSequence(
  sequence: Int32Array,
  grouping: Grouping,
): Int32Array {
  const rank = new Int32Array(sequence.length);
  for (const [i, card] of sequence.entries()) rank[card] = i;
  return Int32Array.from(sequence).sort(
    (a, b) =>
      (grouping.group[a] ?? 0) - (grouping.group[b] ?? 0) ||
      (rank[a] ?? 0) - (rank[b] ?? 0),
  );
}

/** Colour names in the order they sit round the wheel, then the greys. */
const HUES: ReadonlyArray<[number, string]> = [
  [15, "Red"],
  [40, "Orange"],
  [68, "Yellow"],
  [160, "Green"],
  [195, "Teal"],
  [255, "Blue"],
  [290, "Purple"],
  [340, "Pink"],
  [360, "Red"],
];
const NEUTRALS = ["White", "Grey", "Black"] as const;
const COLOUR_ORDER = [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Teal",
  "Blue",
  "Purple",
  "Pink",
  ...NEUTRALS,
];

/** The name of a colour packed as 0xRRGGBB. */
export function colourName(rgb: number): string {
  const r = ((rgb >> 16) & 0xff) / 255;
  const g = ((rgb >> 8) & 0xff) / 255;
  const b = (rgb & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const chroma = max - min;
  if (chroma < 0.12 || light < 0.12 || light > 0.94) {
    if (light > 0.75) return "White";
    if (light < 0.25) return "Black";
    return "Grey";
  }
  let hue: number;
  if (max === r) hue = ((g - b) / chroma + 6) % 6;
  else if (max === g) hue = (b - r) / chroma + 2;
  else hue = (r - g) / chroma + 4;
  const degrees = hue * 60;
  for (const [limit, name] of HUES) if (degrees < limit) return name;
  return "Red";
}

/** Cards grouped by the name of their main colour, round the wheel and then the greys; cards with none come last. */
export function colourGroups(colors: Int32Array, none: string): Grouping {
  const names = Array.from(colors, (rgb) => (rgb < 0 ? none : colourName(rgb)));
  const sizes = new Map<string, number>();
  for (const name of names) sizes.set(name, (sizes.get(name) ?? 0) + 1);
  const order = [...COLOUR_ORDER, none].filter((name) => sizes.has(name));
  const at = new Map(order.map((name, i) => [name, i]));
  return {
    group: Int32Array.from(names, (name) => at.get(name) ?? 0),
    groups: order.map((label) => ({ label, count: sizes.get(label) ?? 0 })),
  };
}
