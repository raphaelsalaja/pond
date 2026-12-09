import type { ExploreLayout } from "@shared/explore-layout";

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
