import { DEFAULT_PREFS } from "@pond/schema";
import type { WireSave } from "@shared/wire";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { normalise } from "@/features/saves/lib/reconcile";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";

const PAGE_SIZE = 250;
const LIBRARY_SIZE = 600;
const PAGES = Math.ceil(LIBRARY_SIZE / PAGE_SIZE);
/** A timer tick, an idle callback and a scan of three pages fit well inside this. */
const SCAN_MS = 1000;
const RUN_MS = 800;

/** A text-only Save that still carries a result. Clearing it is real enrichment work that needs no model, so a test sees every run. */
const STALE = { sensitiveScore: 0.5, sensitiveModel: "old-model" };
const CLEARED = { sensitiveScore: null, sensitiveModel: null };
const PREFS = {
  ...DEFAULT_PREFS,
  ai: {
    ...DEFAULT_PREFS.ai,
    semanticSearch: false,
    enableSensitiveContent: true,
  },
};

let library: Array<WireSave> = [];
let ran: Array<string> = [];
let runMs = RUN_MS;
let pagesRead = 0;
let failNextPage = false;
let onPage: () => void = () => {};
let stop: () => void = () => {};

function saveId(index: number): string {
  return `save-${String(index).padStart(4, "0")}`;
}

/** The sweep starts once per window, so each test loads its own copy. */
async function start() {
  const sweep = await import("./sweep");
  const { enrichmentMonitor } =
    await import("@/features/enrichment/state/enrichment-monitor");
  const { pool } = await import("@/features/saves/pool");
  const { loadPrefs } = await import("@/shared/state/prefs");
  await loadPrefs();
  stop = sweep.startEnrichmentSweep();
  return {
    pool,
    rescan: () => sweep.rescanEnrichment(),
    queued: () => enrichmentMonitor.snapshot().activeKeys,
  };
}

/** Memory pressure, serious heat and a hidden window all pause through the same check. */
function setPaused(paused: boolean): void {
  bridge.emit("onMachinePace", {
    thermal: "nominal",
    onBattery: false,
    memoryPressure: paused ? "critical" : "normal",
  });
}

/** What another Pond process reports after it edits a Save. */
function editElsewhere(
  id: string,
  patch: Partial<typeof STALE & { deletedAt: number }>,
): void {
  library = library.map((row) => (row.id === id ? { ...row, ...patch } : row));
  bridge.emit("onSyncAction", {
    id: 1,
    batchId: "batch",
    actor: "agent",
    action: "U",
    modelName: "save",
    modelId: id,
    data: patch,
    prevData: null,
    actorReason: null,
    createdAt: 0,
  });
}

/** The first import compiles the whole sweep, which can take longer than one test is given. */
beforeAll(async () => {
  await import("./sweep");
  await import("@/features/enrichment/state/enrichment-monitor");
  await import("@/features/saves/pool");
  await import("@/shared/state/prefs");
}, 30_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  library = Array.from({ length: LIBRARY_SIZE }, (_, index) =>
    wireSave({ id: saveId(index), savedAt: LIBRARY_SIZE - index, ...STALE }),
  );
  pagesRead = 0;
  failNextPage = false;
  onPage = () => {};
  ran = [];
  runMs = RUN_MS;
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () => PREFS,
      "library.rescan": () => ({ updated: 0, total: 0, missingFiles: [] }),
      "saves.listPage": (params) => {
        pagesRead += 1;
        onPage();
        if (failNextPage) {
          failNextPage = false;
          throw new Error("database is busy");
        }
        const cursor = params?.cursor;
        const from = cursor
          ? library.findIndex((row) => row.id === cursor.id) + 1
          : 0;
        const rows = library.slice(from, from + PAGE_SIZE);
        const last = rows.at(-1);
        const more = from + PAGE_SIZE < library.length;
        return {
          rows,
          nextCursor:
            more && last ? { savedAt: last.savedAt, id: last.id } : null,
          total: null,
        };
      },
      "saves.patchDerived": async ({ id }) => {
        ran.push(id);
        /** Stands in for a model, so the backlog outlasts a pause. */
        await new Promise((resolve) => {
          setTimeout(resolve, runMs);
        });
        return { ok: true };
      },
      "saves.getMany": ({ ids }) =>
        library.filter((row) => ids.includes(row.id)),
    },
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("pausing enrichment", () => {
  it("keeps the backlog and reads no pages across a pause", async () => {
    const { queued } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(pagesRead).toBe(PAGES);

    setPaused(true);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    const ranBeforePause = ran.length;
    const waiting = queued().size;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ran).toHaveLength(ranBeforePause);
    expect(queued().size).toBe(waiting);
    expect(waiting + ranBeforePause).toBe(LIBRARY_SIZE);

    setPaused(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pagesRead).toBe(PAGES);
    expect(ran.length).toBeGreaterThan(ranBeforePause + 5);
    expect(new Set(ran).size).toBe(ran.length);
  });

  it("reads no pages when pauses come in quick succession", async () => {
    const { queued } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    for (let flap = 0; flap < 5; flap += 1) {
      setPaused(true);
      await vi.advanceTimersByTimeAsync(SCAN_MS);
      setPaused(false);
      await vi.advanceTimersByTimeAsync(SCAN_MS);
    }
    expect(pagesRead).toBe(PAGES);
    expect(queued().size).toBeGreaterThan(LIBRARY_SIZE - 20);
  });

  it("finishes a first scan that a pause interrupted from the page it reached", async () => {
    onPage = () => {
      if (pagesRead === 2) setPaused(true);
    };
    const { queued } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(pagesRead).toBe(2);

    setPaused(false);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(pagesRead).toBe(PAGES);
    expect(queued().size + ran.length).toBe(LIBRARY_SIZE);
  });

  it("scans only the Saves that changed during the pause", async () => {
    library = library.map((row) => ({ ...row, ...CLEARED }));
    const { pool, queued } = await start();
    const [held, unloaded, trashed] = [saveId(1), saveId(500), saveId(501)];
    const row = normalise(library[1]);
    if (!row) throw new Error("The fixture should be a readable Save");
    pool.upsert(row);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(queued().size).toBe(0);
    pagesRead = 0;

    setPaused(true);
    pool.upsert({ ...row, ...STALE });
    editElsewhere(unloaded, STALE);
    editElsewhere(trashed, { ...STALE, deletedAt: 1 });
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(ran).toEqual([]);

    setPaused(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran.toSorted()).toEqual([held, unloaded]);
    expect(pagesRead).toBe(0);
  });

  it("drops a queued Save that was trashed during the pause", async () => {
    const { queued } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    const trashed = saveId(LIBRARY_SIZE - 1);
    expect(queued()).toContain(`sensitive-content:${trashed}`);

    setPaused(true);
    editElsewhere(trashed, { deletedAt: 1 });
    setPaused(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(queued()).not.toContain(`sensitive-content:${trashed}`);
  });

  it.each([
    [
      "processing preferences changed",
      () => {
        bridge.emit("onPrefsChanged", {
          ...PREFS,
          ai: { ...PREFS.ai, enableOcr: !PREFS.ai.enableOcr },
        });
      },
    ],
    [
      "someone asked for a check",
      (rescan: () => void) => {
        rescan();
      },
    ],
  ])("runs one full scan after a pause in which %s", async (_, change) => {
    const { rescan } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    pagesRead = 0;

    setPaused(true);
    change(rescan);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(pagesRead).toBe(0);

    setPaused(false);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(pagesRead).toBe(PAGES);
  });

  it("repeats a full scan that missed a page", async () => {
    failNextPage = true;
    const { queued } = await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(queued().size).toBe(0);

    setPaused(true);
    setPaused(false);
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(queued().size).toBeGreaterThan(LIBRARY_SIZE - 5);
  });
});

async function runsIn(ms: number): Promise<number> {
  const before = ran.length;
  await vi.advanceTimersByTimeAsync(ms);
  return ran.length - before;
}

describe("pacing enrichment", () => {
  it("rests after each quick run on battery, and shares rests again on power", async () => {
    runMs = 40;
    await start();
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    /** A rest after every run would allow 13. */
    expect(await runsIn(6000)).toBeGreaterThan(40);

    bridge.emit("onMachinePace", { thermal: "nominal", onBattery: true });
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(await runsIn(10_400)).toBeLessThanOrEqual(11);

    bridge.emit("onMachinePace", { thermal: "nominal", onBattery: false });
    await vi.advanceTimersByTimeAsync(SCAN_MS);
    expect(await runsIn(6000)).toBeGreaterThan(40);
  });
});
