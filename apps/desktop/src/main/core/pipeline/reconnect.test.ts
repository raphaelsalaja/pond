import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPS, saves, tasks } from "@pond/schema/db";
import type { Op, Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app, net } from "electron";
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
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { RateLimitedError, TransientError } from "./extractors/errors";
import { pauseSource, resumeSource } from "./rate-governor";
import {
  cancelSaveIngest,
  kickReconciler,
  startReconciler,
} from "./reconciler";
import { POLL_INTERVAL_MS, WORKERS } from "./reconciler-config";
import { maxAttemptsFor } from "./specs";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const MINUTE_MS = 60_000;
/** `drops` counts the times open requests were cut off. */
const network = { online: true, drops: 0, slowMs: 0 };
const deadSites = new Set<string>();
const busySites = new Set<string>();
let runs: Array<{ saveId: string; at: number }> = [];

async function download(saveId: string): Promise<void> {
  runs.push({ saveId, at: Date.now() });
  if (busySites.has(saveId)) throw new RateLimitedError(3600);
  const { online, drops } = network;
  if (online && network.slowMs > 0) {
    await new Promise((resolve) => {
      setTimeout(resolve, network.slowMs);
    });
  }
  if (!online || network.drops > drops || deadSites.has(saveId)) {
    throw new TransientError("site unreachable");
  }
}

function setConnected(connected: boolean): void {
  network.online = connected;
  if (!connected) network.drops += 1;
}

const realImmediate = setImmediate;

async function advance(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await vi.advanceTimersByTimeAsync(
      Math.min(POLL_INTERVAL_MS, end - Date.now()),
    );
    await new Promise((resolve) => {
      realImmediate(resolve);
    });
  }
}

async function queue(id: string, op: Op, source: Source = "web") {
  const db = await getDb();
  const now = new Date();
  db.insert(saves)
    .values({
      id,
      source,
      sourceId: id,
      url: `https://${id}.example.com/`,
      status: "ingesting",
    })
    .run();
  db.insert(tasks)
    .values({
      id: `${id}-task`,
      saveId: id,
      source,
      op,
      maxAttempts: maxAttemptsFor(op),
      nextRunAt: now,
      createdAt: now,
    })
    .run();
  kickReconciler();
}

async function taskOf(id: string) {
  const db = await getDb();
  return db
    .select({ status: tasks.status, attempts: tasks.attempts })
    .from(tasks)
    .where(eq(tasks.saveId, id))
    .get();
}

const runsOf = (id: string) => runs.filter((run) => run.saveId === id).length;

describe.skipIf(!nativeSqliteAvailable())("retrying after an outage", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-reconnect-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Reconnect.pond"));
    await getDb();
    /** The queue loads this, and `sharp` with it, on its first run. */
    await import("../split-save");
    for (const op of OPS) Object.assign(WORKERS, { [op]: download });
    Object.assign(net, { isOnline: () => network.online });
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
    startReconciler();
    await advance(1000);
  });

  beforeEach(async () => {
    setConnected(true);
    network.slowMs = 0;
    deadSites.clear();
    busySites.clear();
    /** Lets the poll notice the connection. */
    await advance(POLL_INTERVAL_MS);
    for (const source of ["web", "youtube"] as const) {
      await resumeSource(source);
    }
    (await getDb()).$raw.exec("DELETE FROM saves; DELETE FROM source_gates");
    runs = [];
  });

  afterEach(() => {
    setConnected(true);
  });

  afterAll(async () => {
    vi.useRealTimers();
    closeDb();
    /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("finishes failed downloads within a poll of reconnecting", async () => {
    setConnected(false);
    await queue("title", "harvest_metadata");
    await queue("media", "fetch_blobs");
    await advance(5 * MINUTE_MS);
    expect((await taskOf("title"))?.status).toBe("deferred");
    setConnected(true);
    await advance(2 * POLL_INTERVAL_MS);
    expect((await taskOf("title"))?.status).toBe("done");
    expect((await taskOf("media"))?.status).toBe("done");
  });

  it("sends one trial request to a Source the outage paused, then the rest", async () => {
    setConnected(false);
    const ids = ["a", "b", "c", "d", "e"];
    for (const id of ids) await queue(id, "harvest_metadata", "youtube");
    await advance(MINUTE_MS);
    runs = [];
    setConnected(true);
    await advance(POLL_INTERVAL_MS);
    expect(runs).toHaveLength(1);
    await advance(MINUTE_MS);
    for (const id of ids) expect((await taskOf(id))?.status).toBe("done");
  });

  it("keeps a connection that drops often from using up the attempts", async () => {
    await queue("flaky", "archive_page");
    network.slowMs = 10_000;
    for (let drop = 0; drop < 20; drop += 1) {
      await advance(7000);
      setConnected(false);
      await advance(6000);
      setConnected(true);
    }
    expect((await taskOf("flaky"))?.status).not.toBe("done");
    /** At most one try for each time the connection came back. */
    expect(runs.length).toBeLessThanOrEqual(21);
    await advance(20_000);
    expect((await taskOf("flaky"))?.status).toBe("done");
  });

  it("leaves alone what did not fail during the outage", async () => {
    deadSites.add("dead");
    busySites.add("busy");
    await queue("dead", "archive_page");
    /** Short enough that its own retry, 96 seconds after it failed at the earliest, can't land in this test. */
    await advance(20_000);
    setConnected(false);
    await queue("busy", "fetch_blobs");
    await queue("cancelled", "fetch_blobs");
    await queue("paused", "fetch_blobs", "tumblr");
    await advance(30_000);
    await cancelSaveIngest("cancelled");
    await pauseSource("tumblr");
    const before = await taskOf("dead");
    runs = [];
    setConnected(true);
    await advance(2 * POLL_INTERVAL_MS);
    expect(runs).toEqual([]);
    expect(await taskOf("dead")).toEqual(before);
    expect((await taskOf("cancelled"))?.status).toBe("cancelled");
    await resumeSource("tumblr");
  });

  it("still gives up on a dead site after an outage", async () => {
    deadSites.add("gone");
    setConnected(false);
    await queue("gone", "archive_page");
    await advance(MINUTE_MS);
    setConnected(true);
    await advance(30 * MINUTE_MS);
    expect(runsOf("gone")).toBe(maxAttemptsFor("archive_page") + 1);
  });
});
