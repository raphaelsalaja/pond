import type { ExploreLayout } from "@shared/explore-layout";

/** World units per grid cell, and the longest side of the card inside it. A camera zoom of 1 draws a card 200 CSS px long. */
export const CELL = 240;
export const CARD = 200;

/**
 * Typed arrays so the frame loop allocates nothing. `left` and `top` are the card's cell box: its place on the map, or
 * where a rearrangement such as Shuffle has moved it for now.
 */
export interface CardSet {
  count: number;
  ids: ReadonlyArray<string>;
  left: Float32Array;
  top: Float32Array;
  /** The card inside its box, offset from the box's corner, kept to its image's aspect ratio. */
  x: Float32Array;
  y: Float32Array;
  w: Float32Array;
  h: Float32Array;
  aspect: Float32Array;
  /** sRGB per card, 0 to 1. */
  rgb: Float32Array;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/** Nothing on the card says its shape until its thumbnail decodes, so it waits as a square. */
const UNKNOWN_ASPECT = 1;

export function setAspect(cards: CardSet, card: number, aspect: number): void {
  const ratio = aspect > 0 ? aspect : UNKNOWN_ASPECT;
  const w = ratio >= 1 ? CARD : CARD * ratio;
  const h = ratio >= 1 ? CARD / ratio : CARD;
  cards.aspect[card] = ratio;
  cards.w[card] = w;
  cards.h[card] = h;
  cards.x[card] = (CARD - w) / 2;
  cards.y[card] = (CARD - h) / 2;
}

export function createCardSet(
  layout: ExploreLayout,
  placeholder: readonly [number, number, number],
): CardSet {
  const count = layout.ids.length;
  const cards: CardSet = {
    count,
    ids: layout.ids,
    left: new Float32Array(count),
    top: new Float32Array(count),
    x: new Float32Array(count),
    y: new Float32Array(count),
    w: new Float32Array(count),
    h: new Float32Array(count),
    aspect: new Float32Array(count),
    rgb: new Float32Array(count * 3),
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  };
  for (let card = 0; card < count; card++) {
    const left = (layout.cols[card] ?? 0) * CELL - CARD / 2;
    const top = (layout.rows[card] ?? 0) * CELL - CARD / 2;
    cards.left[card] = left;
    cards.top[card] = top;
    setAspect(cards, card, layout.aspects[card] ?? 0);
    const color = layout.colors[card] ?? -1;
    const [r, g, b] =
      color < 0
        ? placeholder
        : [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    cards.rgb[card * 3] = r / 255;
    cards.rgb[card * 3 + 1] = g / 255;
    cards.rgb[card * 3 + 2] = b / 255;
  }
  cards.bounds = cellBounds(cards.left, cards.top);
  return cards;
}

/** Each card's box in world units for a cell on the grid: what `ExploreScene.arrange` takes. */
export function cellPlaces(cols: Int32Array, rows: Int32Array) {
  return {
    left: Float32Array.from(cols, (col) => col * CELL - CARD / 2),
    top: Float32Array.from(rows, (row) => row * CELL - CARD / 2),
  };
}

/** The world box that cards with these cell corners cover. */
export function cellBounds(
  left: Float32Array,
  top: Float32Array,
): CardSet["bounds"] {
  if (left.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let card = 0; card < left.length; card++) {
    const x = left[card] ?? 0;
    const y = top[card] ?? 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + CARD);
    maxY = Math.max(maxY, y + CARD);
  }
  return { minX, minY, maxX, maxY };
}

/** The world point at the centre of the view, and CSS px per world unit. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** The camera that shows the whole map with a little margin. */
export function fitCamera(
  bounds: CardSet["bounds"],
  width: number,
  height: number,
): Camera {
  const spanX = Math.max(CELL, bounds.maxX - bounds.minX);
  const spanY = Math.max(CELL, bounds.maxY - bounds.minY);
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom: 0.92 * Math.min(width / spanX, height / spanY),
  };
}
