import { DEFAULT_PREFS } from "@pond/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { embedModelVersion } from "@/features/enrichment/lib/embeddings";
import { enrichmentMonitor } from "@/features/enrichment/state/enrichment-monitor";
import { normalise } from "@/features/saves/lib/reconcile";
import { bulkUpsertSaves, pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { loadPrefs } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { rescanEnrichment, startEnrichmentSweep } from "./sweep";

const LIBRARY_SIZE = 600;
/** What the renderer pool holds after boot: its first page. */
const POOL_FIRST_PAGE = 250;

const unembedded = Array.from({ length: LIBRARY_SIZE }, (_, index) =>
  wireSave({
    id: `save-${String(index).padStart(4, "0")}`,
    title: `Save ${index}`,
    status: "complete",
    savedAt: LIBRARY_SIZE - index,
  }),
);

let library = unembedded;
let pageSizes: Array<number> = [];
/** How many timers queued by earlier pages had run by the time each page was read. */
let turnsBefore: Array<number> = [];
let turns = 0;
let pagesWithTasks = 0;
let stop: () => void = () => {};

beforeEach(async () => {
  vi.useFakeTimers();
  pool.clear();
  library = unembedded;
  pageSizes = [];
  turnsBefore = [];
  turns = 0;
  pagesWithTasks = 0;
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () => ({
        ...DEFAULT_PREFS,
        ai: { ...DEFAULT_PREFS.ai, semanticSearch: true },
      }),
      "library.rescan": () => ({ updated: 0, total: 0, missingFiles: [] }),
      "saves.listPage": (params) => {
        const size = params?.limit ?? 250;
        const cursor = params?.cursor;
        pageSizes.push(size);
        if (!params?.withoutTasks) pagesWithTasks += 1;
        turnsBefore.push(turns);
        setTimeout(() => {
          turns += 1;
        }, 0);
        const start = cursor
          ? library.findIndex((row) => row.id === cursor.id) + 1
          : 0;
        const rows = library.slice(start, start + size);
        const last = rows.at(-1);
        const more = start + size < library.length;
        return {
          rows,
          nextCursor:
            more && last ? { savedAt: last.savedAt, id: last.id } : null,
          total: cursor ? null : library.length,
        };
      },
      /** Both hold the drain at its first pair, so the backlog still shows everything the scan found. */
      "saves.embeddingInput": () => new Promise(() => {}),
      "saves.getMany": () => new Promise(() => {}),
    },
  });
  await loadPrefs();
  bulkUpsertSaves(
    library
      .slice(0, POOL_FIRST_PAGE)
      .map((row) => normalise(row))
      .filter((save): save is Save => save !== null),
  );
});

afterEach(() => {
  stop();
  pool.clear();
  vi.useRealTimers();
});

it("finds every Save in the Library, not only the rows the pool has paged in", async () => {
  stop = startEnrichmentSweep();
  await vi.advanceTimersByTimeAsync(1000);

  const queued = enrichmentMonitor.snapshot().activeKeys;
  expect(queued.size).toBe(LIBRARY_SIZE);
  expect(queued.has(`textEmbedding:${library.at(-1)?.id}`)).toBe(true);
  expect([...pool.ids()].length).toBe(POOL_FIRST_PAGE);
  expect(Math.max(...pageSizes)).toBeLessThanOrEqual(POOL_FIRST_PAGE);
  expect(pagesWithTasks).toBe(0);
});

it("lets the app catch up between pages", async () => {
  rescanEnrichment();
  await vi.advanceTimersByTimeAsync(1000);
  expect(turnsBefore).toEqual([0, 1, 2]);
});

it("queues only the Saves whose text changed since they were embedded", async () => {
  pool.clear();
  library = ["current", "changed"].map((id) =>
    wireSave({
      id,
      title: id,
      embeddingModel: embedModelVersion(),
      embeddingInput: id === "current" ? "input-1" : null,
    }),
  );
  rescanEnrichment();
  await vi.advanceTimersByTimeAsync(1000);
  expect([...enrichmentMonitor.snapshot().activeKeys]).toEqual([
    "textEmbedding:changed",
  ]);
});
