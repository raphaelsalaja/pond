/** Rows resolved per page. The backlog itself holds only key strings, so memory tracks this number, not the Library's size. */
export const ENRICHMENT_BATCH_SIZE = 8;
/** A switch to another enricher recycles the inference worker once this many runs have used it, so one model family is resident at a time. */
const RECYCLE_AT_SWITCH_AFTER_RUNS = 8;
/**
 * The worker never idles under a long backlog, so it is recycled even inside one enricher; WASM memory only shrinks when the worker ends.
 * Loading a model again takes seconds, so quick runs also have to add up to enough work to be worth it.
 */
export const RECYCLE_AFTER_RUNS = 64;
export const RECYCLE_AFTER_WORK_MS = 30_000;

export interface BacklogItem {
  key: string;
  enricherId: string;
  saveId: string;
}

function backlogKey(enricherId: string, saveId: string): string {
  return `${enricherId}:${saveId}`;
}

/**
 * Pending (enricher, Save) pairs as key strings, grouped by enricher in registry order so dependencies run first and one model stays warm across a page.
 * @remarks Rows and decoded media are never stored here; the drain resolves each page from the pool when it runs.
 */
export class EnrichmentBacklog {
  readonly #groups = new Map<string, Map<string, string>>();
  #current: string | null = null;

  constructor(enricherIds: ReadonlyArray<string>) {
    for (const id of enricherIds) this.#groups.set(id, new Map());
  }

  get size(): number {
    let total = 0;
    for (const group of this.#groups.values()) total += group.size;
    return total;
  }

  keys(): Set<string> {
    const keys = new Set<string>();
    for (const group of this.#groups.values()) {
      for (const key of group.values()) keys.add(key);
    }
    return keys;
  }

  has(enricherId: string, saveId: string): boolean {
    return this.#groups.get(enricherId)?.has(saveId) ?? false;
  }

  add(enricherId: string, saveId: string): void {
    const group = this.#groups.get(enricherId);
    if (!group || group.has(saveId)) return;
    group.set(saveId, backlogKey(enricherId, saveId));
  }

  delete(enricherId: string, saveId: string): void {
    this.#groups.get(enricherId)?.delete(saveId);
  }

  /** Drops every pair for these Saves, so a scoped scan can add back only what is still eligible. */
  forget(saveIds: Iterable<string>): void {
    for (const saveId of saveIds) {
      for (const group of this.#groups.values()) group.delete(saveId);
    }
  }

  clear(): void {
    for (const group of this.#groups.values()) group.clear();
  }

  /** The next page, all from one enricher: the one already running while it has work, else the first in registry order. */
  nextBatch(size = ENRICHMENT_BATCH_SIZE): Array<BacklogItem> {
    const enricherId = this.#pickGroup();
    if (enricherId === null) return [];
    const group = this.#groups.get(enricherId);
    if (!group) return [];
    const batch: Array<BacklogItem> = [];
    for (const [saveId, key] of group) {
      if (batch.length >= size) break;
      batch.push({ key, enricherId, saveId });
    }
    return batch;
  }

  #pickGroup(): string | null {
    if (
      this.#current !== null &&
      (this.#groups.get(this.#current)?.size ?? 0) > 0
    ) {
      return this.#current;
    }
    for (const [id, group] of this.#groups) {
      if (group.size > 0) {
        this.#current = id;
        return id;
      }
    }
    this.#current = null;
    return null;
  }
}

export interface DrainDependencies {
  /** True when machine pace has paused enrichment. */
  suspended(): boolean;
  /** Brings evicted rows for one page back into the pool. */
  load(saveIds: ReadonlyArray<string>): Promise<void>;
  /** Runs one pair, resolving to how long it took, or null when it was skipped without running a model. The drain removes it from the backlog afterwards whatever the outcome, unless a pause is what skipped it. */
  run(item: BacklogItem): Promise<number | null>;
  /** Ends the inference worker once its in-flight work has finished. */
  recycle(): Promise<void>;
  /** Called after each pair leaves the backlog. */
  changed(): void;
}

/** Pages through the backlog one batch at a time and runs each pair in turn, recycling the worker between model families and after a bounded number of runs. */
export function createBacklogDrain(
  backlog: EnrichmentBacklog,
  dependencies: DrainDependencies,
): () => Promise<void> {
  let running: Promise<void> | null = null;
  let runsSinceRecycle = 0;
  let workSinceRecycle = 0;
  let lastEnricherId: string | null = null;

  async function drain(): Promise<void> {
    while (!dependencies.suspended()) {
      const batch = backlog.nextBatch();
      const first = batch[0];
      if (!first) return;
      const switching =
        lastEnricherId !== null && first.enricherId !== lastEnricherId;
      if (
        (switching && runsSinceRecycle >= RECYCLE_AT_SWITCH_AFTER_RUNS) ||
        (runsSinceRecycle >= RECYCLE_AFTER_RUNS &&
          workSinceRecycle >= RECYCLE_AFTER_WORK_MS)
      ) {
        await dependencies.recycle();
        runsSinceRecycle = 0;
        workSinceRecycle = 0;
      }
      lastEnricherId = first.enricherId;
      await dependencies.load(batch.map((item) => item.saveId));
      for (const item of batch) {
        if (dependencies.suspended()) return;
        if (!backlog.has(item.enricherId, item.saveId)) continue;
        let paused = false;
        try {
          const took = await dependencies.run(item);
          if (took === null) {
            paused = dependencies.suspended();
          } else {
            runsSinceRecycle += 1;
            workSinceRecycle += took;
          }
        } finally {
          if (!paused) {
            backlog.delete(item.enricherId, item.saveId);
            dependencies.changed();
          }
        }
      }
    }
  }

  function start(): Promise<void> {
    running ??= drain()
      .finally(() => {
        running = null;
      })
      .then(() => {
        /** A scan can add work after the last page was read but before this settled. */
        if (backlog.size > 0 && !dependencies.suspended()) void start();
      });
    return running;
  }
  return start;
}
