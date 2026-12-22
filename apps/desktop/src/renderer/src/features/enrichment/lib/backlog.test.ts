import { describe, expect, it } from "vitest";
import type { BacklogItem } from "./backlog";
import {
  createBacklogDrain,
  ENRICHMENT_BATCH_SIZE,
  EnrichmentBacklog,
  RECYCLE_AFTER_RUNS,
  RECYCLE_AFTER_WORK_MS,
} from "./backlog";

const ENRICHERS = ["caption", "ocr", "clip"];

function ids(count: number, prefix = "save"): Array<string> {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

interface Harness {
  backlog: EnrichmentBacklog;
  drain: () => Promise<void>;
  events: Array<string>;
  pages: Array<ReadonlyArray<string>>;
  ran: Array<BacklogItem>;
  setSuspended(value: boolean): void;
  suspended(): boolean;
  maxConcurrent(): number;
}

function harness(
  options: {
    onRun?: (item: BacklogItem, backlog: EnrichmentBacklog) => void;
    skip?: (item: BacklogItem) => boolean;
    fail?: (item: BacklogItem) => boolean;
    runMs?: number;
  } = {},
): Harness {
  const backlog = new EnrichmentBacklog(ENRICHERS);
  const events: Array<string> = [];
  const pages: Array<ReadonlyArray<string>> = [];
  const ran: Array<BacklogItem> = [];
  let suspended = false;
  let active = 0;
  let peak = 0;
  const drain = createBacklogDrain(backlog, {
    suspended: () => suspended,
    async load(saveIds) {
      pages.push([...saveIds]);
    },
    async run(item) {
      active += 1;
      peak = Math.max(peak, active);
      try {
        await Promise.resolve();
        options.onRun?.(item, backlog);
        if (options.fail?.(item)) throw new Error("model crashed");
        if (options.skip?.(item)) return null;
        ran.push(item);
        events.push(`run ${item.key}`);
        return options.runMs ?? RECYCLE_AFTER_WORK_MS / RECYCLE_AFTER_RUNS;
      } finally {
        active -= 1;
      }
    },
    async recycle() {
      events.push("recycle");
    },
    changed() {},
  });
  return {
    backlog,
    drain,
    events,
    pages,
    ran,
    setSuspended(value) {
      suspended = value;
    },
    suspended: () => suspended,
    maxConcurrent: () => peak,
  };
}

describe("enrichment backlog", () => {
  it("resolves rows one small page at a time however large the backlog", async () => {
    const h = harness();
    for (const id of ids(1000)) h.backlog.add("caption", id);

    await h.drain();

    expect(h.ran).toHaveLength(1000);
    expect(h.pages.length).toBe(1000 / ENRICHMENT_BATCH_SIZE);
    for (const page of h.pages) {
      expect(page.length).toBeLessThanOrEqual(ENRICHMENT_BATCH_SIZE);
    }
    expect(h.maxConcurrent()).toBe(1);
    expect(h.backlog.size).toBe(0);
  });

  it("finishes one enricher before the next, in registry order", async () => {
    const h = harness();
    h.backlog.add("clip", "a");
    h.backlog.add("caption", "a");
    h.backlog.add("ocr", "a");
    h.backlog.add("caption", "b");

    await h.drain();

    expect(h.ran.map((item) => item.key)).toEqual([
      "caption:a",
      "caption:b",
      "ocr:a",
      "clip:a",
    ]);
  });

  it("recycles the worker between model families and inside a long run", async () => {
    const h = harness();
    const captions = RECYCLE_AFTER_RUNS + ENRICHMENT_BATCH_SIZE;
    for (const id of ids(captions)) h.backlog.add("caption", id);
    for (const id of ids(ENRICHMENT_BATCH_SIZE)) h.backlog.add("ocr", id);

    await h.drain();

    const recycles = h.events.flatMap((event, index) =>
      event === "recycle" ? [index] : [],
    );
    expect(recycles).toEqual([
      RECYCLE_AFTER_RUNS,
      RECYCLE_AFTER_RUNS + 1 + ENRICHMENT_BATCH_SIZE,
    ]);
    expect(h.events.at(RECYCLE_AFTER_RUNS + 2 + ENRICHMENT_BATCH_SIZE)).toBe(
      "run ocr:save-0",
    );
  });

  it("keeps the model through quick runs until they add up to enough work", async () => {
    const h = harness({ runMs: 250 });
    /** 120 runs, a whole number of pages: the drain checks between pages. */
    const enough = RECYCLE_AFTER_WORK_MS / 250;
    for (const id of ids(enough + ENRICHMENT_BATCH_SIZE)) {
      h.backlog.add("caption", id);
    }

    await h.drain();

    expect(h.events.indexOf("recycle")).toBe(enough);
    expect(h.events.lastIndexOf("recycle")).toBe(enough);
  });

  it("keeps a warm worker for a short trickle of new Saves", async () => {
    const h = harness();
    h.backlog.add("caption", "new");
    h.backlog.add("ocr", "new");
    h.backlog.add("clip", "new");

    await h.drain();

    expect(h.events).not.toContain("recycle");
  });

  it("doesn't count skipped pairs toward a recycle", async () => {
    const h = harness({ skip: (item) => item.saveId !== "last" });
    for (const id of ids(RECYCLE_AFTER_RUNS * 2)) h.backlog.add("caption", id);
    h.backlog.add("ocr", "last");

    await h.drain();

    expect(h.events).toEqual(["run ocr:last"]);
  });

  it("stops paging while enrichment is paused and resumes where it left off", async () => {
    const h = harness({
      onRun(item) {
        if (item.saveId === "save-2") h.setSuspended(true);
      },
    });
    for (const id of ids(20)) h.backlog.add("caption", id);

    await h.drain();
    expect(h.ran).toHaveLength(3);
    expect(h.backlog.size).toBe(17);

    h.setSuspended(false);
    await h.drain();
    expect(h.ran).toHaveLength(20);
  });

  it("keeps a pair that a pause stopped before its model ran", async () => {
    let pausedOnce = false;
    const h = harness({
      onRun(item) {
        if (item.saveId !== "save-1" || pausedOnce) return;
        pausedOnce = true;
        h.setSuspended(true);
      },
      skip: () => h.suspended(),
    });
    for (const id of ids(3)) h.backlog.add("caption", id);

    await h.drain();
    expect(h.ran.map((item) => item.saveId)).toEqual(["save-0"]);

    h.setSuspended(false);
    await h.drain();
    expect(h.ran.map((item) => item.saveId)).toEqual([
      "save-0",
      "save-1",
      "save-2",
    ]);
  });

  it("picks up pairs a scan adds while it drains", async () => {
    const h = harness({
      onRun(item, backlog) {
        if (item.saveId === "first") backlog.add("ocr", "later");
      },
    });
    h.backlog.add("caption", "first");

    await h.drain();

    expect(h.ran.map((item) => item.key)).toEqual([
      "caption:first",
      "ocr:later",
    ]);
  });

  it("skips pairs a scoped scan dropped from the current page", async () => {
    const h = harness({
      onRun(item, backlog) {
        if (item.saveId === "save-0") backlog.forget(["save-1"]);
      },
    });
    for (const id of ids(3)) h.backlog.add("caption", id);

    await h.drain();

    expect(h.ran.map((item) => item.saveId)).toEqual(["save-0", "save-2"]);
  });

  it("removes a pair whose run threw and keeps going", async () => {
    const h = harness({ fail: (item) => item.saveId === "save-0" });
    for (const id of ids(2)) h.backlog.add("caption", id);

    await expect(h.drain()).rejects.toThrow("model crashed");
    expect(h.backlog.has("caption", "save-0")).toBe(false);

    await h.drain();
    expect(h.ran.map((item) => item.saveId)).toEqual(["save-1"]);
  });

  it("publishes pending pairs as keys", () => {
    const backlog = new EnrichmentBacklog(ENRICHERS);
    backlog.add("ocr", "b");
    backlog.add("caption", "a");
    backlog.add("unknown", "c");

    expect(backlog.keys()).toEqual(new Set(["caption:a", "ocr:b"]));
    expect(backlog.size).toBe(2);
  });
});
