/**
 * The lasso a Shift-drag draws over Explore: a loop of screen points, and which card rects it catches. A card is caught
 * when the loop surrounds its centre or any corner, or when the loop passes over it.
 */

export interface LoopPoint {
  x: number;
  y: number;
}

export interface LoopRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** CSS px the pointer must move before the lasso takes another point. */
export const LASSO_STEP = 5;

/** Whether `x`, `y` lies inside the closed `loop`, by counting crossings of a ray to its right. */
export function insideLoop(
  loop: ReadonlyArray<LoopPoint>,
  x: number,
  y: number,
): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (!a || !b) continue;
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

/** Whether the closed `loop` catches `rect`. */
export function loopCatches(
  loop: ReadonlyArray<LoopPoint>,
  rect: LoopRect,
): boolean {
  if (loop.length < 3) return false;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  for (const [x, y] of [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left, rect.top],
    [right, rect.top],
    [rect.left, bottom],
    [right, bottom],
  ] as const) {
    if (insideLoop(loop, x, y)) return true;
  }
  return loop.some(
    (point) =>
      point.x >= rect.left &&
      point.x <= right &&
      point.y >= rect.top &&
      point.y <= bottom,
  );
}

/** A square round a point: its centre and half its side, in CSS px. */
export interface LoopReach {
  x: number;
  y: number;
  reach: number;
}

/** The smallest box round the loop, as its centre and the larger half-side, for a quadtree query. */
export function loopReach(loop: ReadonlyArray<LoopPoint>): LoopReach {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const { x, y } of loop) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    reach: Math.max(x1 - x0, y1 - y0) / 2,
  };
}
