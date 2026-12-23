import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { syncConfigFor } from "@pond/schema/sources";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import type { ListEntry } from "../refresh/harvest/list-types";
import { listQueueItem, listRecovery } from "../sync/list-seed";
import { loadListRecovery } from "../sync/sync-recovery";
import { enqueue } from "./enqueue";
import { holdsHarvest } from "./harvest-freshness";
import { startReconciler } from "./reconciler";
import { MAX_BACKGROUND_INFLIGHT, WORKERS } from "./reconciler-config";
import { governedSave } from "./request-pace";

/**
 * Drives the real list Seeds, queue, request ledger, and governor on a fake clock. Only the work inside each task
 * is simulated: it takes as long as `WORK_MS` says, and a harvest asks the governor before it "sends".
 *
 * `POND_BENCH_SCENARIO="several sites" POND_BENCH_SAVES=5653 POND_BENCH_OUT=<file>` with `--testTimeout=0` runs it at
 * the size of a large first import and appends the results. `"one site"` imports everything from Instagram.
 */
const SAVES = Number(process.env.POND_BENCH_SAVES ?? 10);

/** Assumed times for one task on a home connection. */
const WORK_MS = {
  harvest: 1500,
  media: 1500,
  avatar: 200,
  card: 800,
  ytdlp: 6000,
  poster: 500,
  finalize: 300,
};
const SAVES_PER_LIST_PAGE = 20;
const HOUR_MS = 60 * 60_000;

const bench = { requests: 0, running: 0, busyMs: 0, peak: 0, since: 0 };

function occupy(change: number): void {
  const at = Date.now();
  bench.busyMs += bench.running * (at - bench.since);
  bench.since = at;
  bench.running += change;
  bench.peak = Math.max(bench.peak, bench.running);
}

async function work(ms: number): Promise<void> {
  if (ms === 0) return;
  occupy(1);
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
  occupy(-1);
}

async function savedPost(saveId: string) {
  const db = await getDb();
  const save = db
    .select({ source: saves.source, rawJson: saves.rawJson })
    .from(saves)
    .where(eq(saves.id, saveId))
    .get();
  if (!save) throw new Error(`no save ${saveId}`);
  return save;
}

const SIMULATED_WORK = {
  harvest_metadata: async (saveId, _payload, ctx) => {
    const { source, rawJson } = await savedPost(saveId);
    if (holdsHarvest(rawJson)) return;
    await governedSave(source, ctx.signal, (pace) =>
      pace(async () => {
        bench.requests += 1;
        await work(WORK_MS.harvest);
        return new Response();
      }),
    );
    const db = await getDb();
    db.update(saves)
      .set({
        rawJson: {
          capture: postCapture(source, saveId, 1),
          extractorId: source,
          extractedAt: new Date().toISOString(),
        },
      })
      .where(eq(saves.id, saveId))
      .run();
  },
  fetch_blobs: () => work(WORK_MS.media),
  fetch_avatar: () => work(WORK_MS.avatar),
  capture_tweet: () => work(WORK_MS.card),
  render_text_cover: () => Promise.resolve(),
  fetch_video_ytdlp: async (saveId) => {
    const { source } = await savedPost(saveId);
    await work(source === "youtube" ? WORK_MS.ytdlp : 0);
  },
  ensure_poster: () => work(WORK_MS.poster),
  finalize: () => work(WORK_MS.finalize),
} satisfies Partial<typeof WORKERS>;

const CountSchema = z.object({ count: z.number() });

/** Every fourth post is a video the CDN serves as a file. */
function postCapture(source: Source, id: string, index: number): Capture {
  const video = index % 4 === 0;
  return {
    source,
    id,
    url: postUrl(source, id),
    description: `Post ${id}`,
    author: { name: "Maker", handle: "maker" },
    media: [
      video
        ? { type: "video", url: `https://cdn.example.com/${id}.mp4` }
        : { type: "image", url: `https://cdn.example.com/${id}.jpg` },
    ],
  };
}

function postUrl(source: Source, id: string): string {
  switch (source) {
    case "instagram":
      return `https://www.instagram.com/p/${id}/`;
    case "tumblr":
      return `https://maker.tumblr.com/post/${id}/post`;
    case "savee":
      return `https://savee.com/i/${id}`;
    case "youtube":
      return `https://www.youtube.com/watch?v=${id}`;
    default:
      return `https://dribbble.com/shots/${id}-shot`;
  }
}

function postId(source: Source, index: number): string {
  if (source === "tumblr" || source === "dribbble") {
    return String(700_000_000_000 + index);
  }
  return `Post${String(index).padStart(7, "0")}`;
}

/** What the list walk hands the sync. Only Sources whose list holds the whole post carry a Capture. */
const WHOLE_POST_LISTS: ReadonlySet<Source> = new Set([
  "instagram",
  "tumblr",
  "savee",
]);

function listEntries(source: Source, count: number): Array<ListEntry> {
  return Array.from({ length: count }, (_, index) => {
    const id = postId(source, index);
    const entry = { sourceId: id, url: postUrl(source, id) };
    return WHOLE_POST_LISTS.has(source)
      ? { ...entry, capture: postCapture(source, id, index) }
      : entry;
  });
}

async function queueList(source: Source, count: number): Promise<void> {
  await enqueue(
    listEntries(source, count).map((entry) => listQueueItem(source, entry)),
    { trigger: `sync:${source}` },
  );
}

const realImmediate = setImmediate;
const settle = () =>
  new Promise<void>((resolve) => {
    realImmediate(() => realImmediate(resolve));
  });

async function counted(sql: string): Promise<number> {
  const { $raw } = await getDb();
  return CountSchema.parse($raw.prepare(sql).get()).count;
}

const unfinished = () =>
  counted("SELECT COUNT(*) AS count FROM saves WHERE status = 'ingesting'");

/** The list walk that found these Saves already spent its own requests, as a real one does. */
async function spendListWalk(source: Source, count: number): Promise<number> {
  const { $raw } = await getDb();
  const pages = Math.ceil(count / SAVES_PER_LIST_PAGE);
  const every = HOUR_MS / syncConfigFor(source).rate.maxPerHour;
  const insert = $raw.prepare(
    `INSERT INTO source_request_ledger (source, requested_at, permits)
    VALUES (?, ?, 1)`,
  );
  for (let page = 0; page < pages; page += 1) {
    insert.run(source, Date.now() - Math.round((page + 1) * every));
  }
  return pages;
}

const round = (value: number) => Math.round(value * 100) / 100;

interface ListPlan {
  source: Source;
  count: number;
}

interface Result {
  hours: number;
  halfHours: number;
  savesPerHour: number;
  requestsPerSave: number;
  averageRunning: number;
  peakRunning: number;
  queueCpuMsPerSave: number;
}

async function drain(plan: ReadonlyArray<ListPlan>): Promise<Result> {
  let total = 0;
  let listPages = 0;
  for (const { source, count } of plan) {
    listPages += await spendListWalk(source, count);
    await queueList(source, count);
    total += count;
  }
  expect(await unfinished()).toBe(total);

  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "setImmediate",
      "clearImmediate",
    ],
  });
  Object.assign(WORKERS, SIMULATED_WORK);
  const started = Date.now();
  bench.since = started;
  const cpu = process.cpuUsage();
  startReconciler();
  let left = total;
  let half = 0;
  for (let step = 0; left > 0; step += 1) {
    await settle();
    await vi.advanceTimersToNextTimerAsync();
    if (step % 50 === 0) {
      left = await unfinished();
      if (half === 0 && left <= total / 2) half = Date.now() - started;
    }
    if (Date.now() - started > 60 * 24 * HOUR_MS) {
      throw new Error(`the queue stalled with ${left} saves left`);
    }
  }
  occupy(0);
  const spent = process.cpuUsage(cpu);
  const elapsed = Date.now() - started;
  return {
    hours: round(elapsed / HOUR_MS),
    halfHours: round(half / HOUR_MS),
    savesPerHour: Math.round(total / (elapsed / HOUR_MS)),
    requestsPerSave: round((bench.requests + listPages) / total),
    averageRunning: round(bench.busyMs / elapsed),
    peakRunning: bench.peak,
    queueCpuMsPerSave: round((spent.user + spent.system) / 1000 / total),
  };
}

function record(scenario: string, result: Result): void {
  const out = process.env.POND_BENCH_OUT;
  if (!out) return;
  appendFileSync(
    out,
    `${JSON.stringify({ scenario, saves: SAVES, ...result })}\n`,
  );
}

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const share = (part: number) => Math.round(SAVES * part);

const PLANS = {
  /** Small enough for a slow CI runner: two Sources whose list holds the whole post, and one whose list doesn't. */
  "three sites": [
    { source: "instagram", count: share(0.6) },
    { source: "tumblr", count: share(0.3) },
    { source: "youtube", count: share(0.1) },
  ],
  "one site": [{ source: "instagram", count: SAVES }],
  "several sites": [
    { source: "instagram", count: share(0.4) },
    { source: "tumblr", count: share(0.2) },
    { source: "savee", count: share(0.2) },
    { source: "youtube", count: share(0.1) },
    { source: "dribbble", count: share(0.1) },
  ],
} satisfies Record<string, ReadonlyArray<ListPlan>>;

/** One per process: the queue and the governor keep their state for as long as Pond runs. */
const SCENARIO = z
  .enum(["three sites", "one site", "several sites"])
  .default("three sites")
  .parse(process.env.POND_BENCH_SCENARIO);

describe.skipIf(!nativeSqliteAvailable())("import throughput", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-throughput-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Throughput.pond"));
    await getDb();
    /** The queue loads this, and `sharp` with it, on its first run. That's slow on Windows and not what's measured. */
    await import("../split-save");
  });

  beforeEach(async () => {
    (await getDb()).$raw.exec("DELETE FROM saves");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    closeDb();
    /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("fills Saves an earlier sync left waiting from the list instead of their own requests", async () => {
    const entries = listEntries("instagram", 3);
    await enqueue(
      entries.slice(0, 2).map(({ url }) => ({ url })),
      { trigger: "sync:instagram" },
    );
    const db = await getDb();
    const [added] = entries.slice(2);
    const recovery = listRecovery(
      "instagram",
      entries,
      loadListRecovery(db, "instagram"),
      added ? [added] : [],
    );
    expect(recovery).toEqual(entries.slice(0, 2));

    await enqueue(
      recovery.map((entry) => listQueueItem("instagram", entry)),
      { trigger: "sync:instagram" },
    );
    const waiting = db.select({ rawJson: saves.rawJson }).from(saves).all();
    expect(waiting.map((save) => save.rawJson?.extractorId)).toEqual([
      "instagram-list-seed",
      "instagram-list-seed",
    ]);
  });

  it(`imports a list from ${SCENARIO}`, async () => {
    const result = await drain(PLANS[SCENARIO]);
    record(SCENARIO, result);
    /** Only YouTube and Dribbble Saves, at most a fifth of a plan, need a request of their own beside the list walks. */
    expect(result.requestsPerSave).toBeLessThan(0.5);
    expect(result.peakRunning).toBe(MAX_BACKGROUND_INFLIGHT);
  });
});
