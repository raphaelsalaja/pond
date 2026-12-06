/**
 * Saves that main just inserted, so the Library grid can play their arrival once. A Save
 * that only shows up because you opened a folder, filtered or scrolled was never noted here,
 * so it lands without motion.
 */
const ARRIVAL_WINDOW_MS = 5000;
const PRUNE_AT = 512;

const arrivals = new Map<string, number>();

function now(): number {
  return performance.now();
}

export function noteSaveArrival(id: string, at = now()): void {
  arrivals.set(id, at);
  if (arrivals.size <= PRUNE_AT) return;
  for (const [key, noted] of arrivals) {
    if (at - noted > ARRIVAL_WINDOW_MS) arrivals.delete(key);
  }
}

/** True once for a Save inserted in the last few seconds; the note is spent either way. */
export function takeSaveArrival(id: string, at = now()): boolean {
  const noted = arrivals.get(id);
  if (noted === undefined) return false;
  arrivals.delete(id);
  return at - noted <= ARRIVAL_WINDOW_MS;
}

export function clearSaveArrivals(): void {
  arrivals.clear();
}
