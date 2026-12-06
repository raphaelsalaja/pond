/**
 * Saves that just arrived through sync, so the Library can animate them in. A Save counts as arrived
 * only when an insert brings an id the pool didn't hold, never when a page load or a scroll mounts a
 * card for a Save that was already there.
 */
type Listener = (ids: ReadonlyArray<string>) => void;

/** A card that mounts later than this after its Save arrived is a recycled or scrolled-to card. */
export const ARRIVAL_WINDOW_MS = 1200;

const arrived = new Map<string, number>();
const listeners = new Set<Listener>();

function now(): number {
  return performance.now();
}

function prune(at: number): void {
  for (const [id, time] of arrived) {
    if (at - time > ARRIVAL_WINDOW_MS) arrived.delete(id);
  }
}

/** Call before the Saves reach the pool, so listeners can measure the grid as it was. */
export function noteArrivals(ids: ReadonlyArray<string>): void {
  if (ids.length === 0) return;
  const at = now();
  prune(at);
  for (const id of ids) arrived.set(id, at);
  for (const listener of listeners) listener(ids);
}

export function onArrivals(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Takes the arrival, so a card animates in once even if it re-renders or remounts. */
export function takeArrival(id: string): boolean {
  const at = arrived.get(id);
  if (at === undefined) return false;
  arrived.delete(id);
  return now() - at <= ARRIVAL_WINDOW_MS;
}
