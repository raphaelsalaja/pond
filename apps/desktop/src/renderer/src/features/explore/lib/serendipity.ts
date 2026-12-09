import type { ExploreLayout } from "@shared/explore-layout";
import type { ExploreArrangement } from "./scene";

/**
 * Every card in a random order, packed into a square grid centred on the map's origin. Shuffle lays the map out this way
 * for a while, so Saves that never sit together meet.
 */
export function shuffledCells(
  count: number,
  random: () => number,
): ExploreArrangement {
  const order = Array.from({ length: count }, (_, i) => i);
  /** Fisher–Yates. */
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const swap = order[i] ?? i;
    order[i] = order[j] ?? j;
    order[j] = swap;
  }
  const side = Math.max(1, Math.ceil(Math.sqrt(count)));
  const offset = Math.floor(side / 2);
  const cols = new Int32Array(count);
  const rows = new Int32Array(count);
  for (const [slot, card] of order.entries()) {
    cols[card] = (slot % side) - offset;
    rows[card] = Math.floor(slot / side) - offset;
  }
  return { cols, rows };
}

/** A card picked at random, other than `not` when there is any other. -1 for an empty map. */
export function randomCard(
  count: number,
  random: () => number,
  not = -1,
): number {
  if (count <= 0) return -1;
  if (count === 1) return 0;
  const pick = Math.floor(random() * (count - (not >= 0 ? 1 : 0)));
  return not >= 0 && pick >= not ? pick + 1 : pick;
}

/** How many Saves on both maps sit in a different cell on the second: 0 whenever Saves only arrived or left. */
export function movedCards(
  before: ExploreLayout,
  after: ExploreLayout,
): number {
  const index = new Map(after.ids.map((id, i) => [id, i]));
  let moved = 0;
  for (const [i, id] of before.ids.entries()) {
    const j = index.get(id);
    if (j === undefined) continue;
    if (before.cols[i] !== after.cols[j] || before.rows[i] !== after.rows[j]) {
      moved++;
    }
  }
  return moved;
}
