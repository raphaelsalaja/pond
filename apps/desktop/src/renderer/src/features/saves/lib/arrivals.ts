/**
 * Saves that just arrived through sync, so the Library can animate them in. A Save counts as arrived
 * only when an insert brings an id the pool didn't hold, never when a page load or a scroll mounts a
 * card for a Save that was already there.
 */
type Listener = (ids: ReadonlyArray<string>) => void;

/** A Save that reaches the grid later than this is no longer fresh enough to announce itself as an arrival. */
export const ARRIVAL_WINDOW_MS = 5000;

/** Repeated small flushes or one larger simultaneous flush are bulk arrivals rather than deliberate single saves. */
const ARRIVAL_BURST_WINDOW_MS = 1500;
const ARRIVAL_BURST_EVENT_THRESHOLD = 3;
const ARRIVAL_BURST_SIZE_THRESHOLD = 5;
const ARRIVAL_BURST_QUIET_MS = 1500;

export interface BulkArrivalExpectation {
  count: number;
}

const arrived = new Map<string, number>();
const listeners = new Set<Listener>();
const arrivalFlushTimes: Array<number> = [];
const bulkExpectations = new Set<BulkArrivalExpectation>();
let burstQuietUntil = 0;

function now(): number {
  return performance.now();
}

function prune(at: number): void {
  for (const [id, time] of arrived) {
    if (at - time > ARRIVAL_WINDOW_MS) arrived.delete(id);
  }
}

function noteBurst(count: number, at: number): void {
  for (let index = arrivalFlushTimes.length - 1; index >= 0; index -= 1) {
    const time = arrivalFlushTimes[index];
    if (time !== undefined && at - time > ARRIVAL_BURST_WINDOW_MS) {
      arrivalFlushTimes.splice(index, 1);
    }
  }
  arrivalFlushTimes.push(at);
  if (
    count >= ARRIVAL_BURST_SIZE_THRESHOLD ||
    arrivalFlushTimes.length >= ARRIVAL_BURST_EVENT_THRESHOLD
  ) {
    burstQuietUntil = Math.max(burstQuietUntil, at + ARRIVAL_BURST_QUIET_MS);
  }
}

/** Call before the Saves reach the pool, so their arrival is remembered before the grid re-reads its query page. */
export function noteArrivals(ids: ReadonlyArray<string>): void {
  if (ids.length === 0) return;
  const at = now();
  prune(at);
  noteBurst(ids.length, at);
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

/** A file import knows its size before the first Save exists, unlike a sync drip that only reveals itself over time. */
export function expectBulkArrivals(
  count: number,
): BulkArrivalExpectation | null {
  if (count < ARRIVAL_BURST_EVENT_THRESHOLD) return null;
  const expectation = { count };
  bulkExpectations.add(expectation);
  return expectation;
}

export function clearBulkArrivalExpectation(
  expectation: BulkArrivalExpectation | null,
): void {
  if (expectation) bulkExpectations.delete(expectation);
}

export function arrivalBurstActive(): boolean {
  return bulkExpectations.size > 0 || now() < burstQuietUntil;
}
