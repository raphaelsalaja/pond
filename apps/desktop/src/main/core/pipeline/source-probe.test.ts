import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app, net } from "electron";
import {
  afterAll,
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
import { setSourceCooldown } from "./rate-governor";
import {
  cancelSaveIngest,
  interruptAndDrainReconciler,
  pauseAndDrainReconciler,
  reinitializeReconciler,
  resumeReconciler,
  startReconciler,
} from "./reconciler";
import { POLL_INTERVAL_MS } from "./reconciler-config";
import { claimSourceProbe } from "./source-admission";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const PAUSE_MS = 60_000;
const MINUTE_MS = 60_000;
const SAVES = 5;
const CountSchema = z.object({ count: z.number() });

/** Seconds from the end of the pause until the site was asked for each Save. */
const waits: Array<number> = [];
let pauseEndsAt = 0;
/** While true, the site leaves each page waiting for `answer`. */
let holding = false;
/** While true, every request is cut off, as in an outage. */
let unreachable = false;
const held: Array<ServerResponse> = [];

function answer(res: ServerResponse, status: number): void {
  res.writeHead(status, { "content-type": "text/html" });
  res.end("<title>Post</title>");
}

const site = createServer((req, res) => {
  if (unreachable) return void res.destroy();
  if (!req.url?.startsWith("/post/")) return answer(res, 404);
  waits.push((Date.now() - pauseEndsAt) / 1000);
  if (holding) held.push(res);
  else answer(res, 200);
});

function answerHeld(status: number): void {
  holding = false;
  for (const res of held.splice(0)) answer(res, status);
}

/** The clock stands still while the real requests run. */
async function until(done: () => Promise<boolean> | boolean): Promise<void> {
  do {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  } while (!(await done()));
}

async function settled(): Promise<boolean> {
  const { $raw } = await getDb();
  const running = CountSchema.parse(
    $raw
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'running'")
      .get(),
  );
  return running.count === held.length;
}

async function pass(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += POLL_INTERVAL_MS) {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    await until(settled);
  }
}

/** The Saves are pages on this computer, queued under another Source, so its pause meets the real harvest. */
async function queueSaves(source: Source): Promise<void> {
  const { $raw } = await getDb();
  const address = z.object({ port: z.number() }).parse(site.address());
  const at = Date.now();
  for (let index = 0; index < SAVES; index += 1) {
    const id = `${source}-${index}`;
    $raw
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status)
        VALUES (?, 'web', ?, ?, 'ingesting')`,
      )
      .run(id, id, `http://127.0.0.1:${address.port}/post/${id}`);
    $raw
      .prepare(
        `INSERT INTO tasks (
          id, save_id, source, op, status, max_attempts, next_run_at, created_at
        ) VALUES (?, ?, ?, 'harvest_metadata', 'pending', 5, ?, ?)`,
      )
      .run(`task-${id}`, id, source, at, at + index);
  }
}

async function gate(source: Source) {
  return (await getDb()).$raw
    .prepare("SELECT state, reason FROM source_gates WHERE source = ?")
    .get(source);
}

/** Queues five Saves behind a rate limit and waits until the first of them is asking the site as the probe. */
async function pauseThenProbe(source: Source): Promise<void> {
  setSourceCooldown(source, PAUSE_MS);
  pauseEndsAt = Date.now() + PAUSE_MS;
  await until(async () => (await gate(source)) !== undefined);
  await queueSaves(source);
  holding = true;
  await pass(PAUSE_MS + POLL_INTERVAL_MS);
  expect(waits).toHaveLength(1);
  expect(await gate(source)).toMatchObject({ state: "half_open" });
}

/** Each test pauses a Source of its own: the governor keeps its state for as long as Pond runs. */
describe.skipIf(!nativeSqliteAvailable())("the probe after a pause", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-source-probe-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Probe.pond"));
    await getDb();
    await new Promise<void>((resolve) => {
      site.listen(0, "127.0.0.1", resolve);
    });
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
    /** The first harvest loads this, which is slow on Windows. */
    await import("./workers/harvest-metadata");
    startReconciler();
    await pauseAndDrainReconciler();
    resumeReconciler();
  });

  beforeEach(async () => {
    (await getDb()).$raw.exec("DELETE FROM saves");
    waits.length = 0;
  });

  afterAll(async () => {
    vi.useRealTimers();
    site.close();
    site.closeAllConnections();
    closeDb();
    /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ["succeeds", "instagram", 200],
    ["finds its post deleted", "tiktok", 404],
  ] as const)(
    "starts the other Saves within a minute once it %s",
    async (_, source, status) => {
      await pauseThenProbe(source);
      answerHeld(status);
      await pass(2 * MINUTE_MS);

      expect(await gate(source)).toEqual({ state: "closed", reason: null });
      expect(waits).toHaveLength(SAVES);
      expect(Math.max(...waits)).toBeLessThan(60);
    },
  );

  it("hands over to one other Save when it is canceled", async () => {
    await pauseThenProbe("threads");
    await cancelSaveIngest("threads-0");
    answerHeld(200);
    await until(
      async () =>
        !z
          .object({ state: z.literal("half_open") })
          .safeParse(await gate("threads")).success,
    );
    expect(await gate("threads")).toEqual({
      state: "open",
      reason: "rate_limit",
    });

    holding = true;
    await pass(MINUTE_MS / 2);
    expect(waits).toHaveLength(2);
    expect(await gate("threads")).toMatchObject({ state: "half_open" });
    answerHeld(200);
    await pass(MINUTE_MS);
    expect(await gate("threads")).toEqual({ state: "closed", reason: null });
  });

  it("frees the source when another Library opens while it runs", async () => {
    await pauseThenProbe("pinterest");
    const drained = interruptAndDrainReconciler();
    answerHeld(200);
    await drained;
    expect(await gate("pinterest")).toEqual({
      state: "open",
      reason: "rate_limit",
    });
    resumeReconciler();
    await pass(MINUTE_MS);
    expect(await gate("pinterest")).toEqual({ state: "closed", reason: null });
  });

  it("starts every Save within a minute of the connection returning when an outage cuts it off", async () => {
    await pauseThenProbe("arena");
    Object.assign(net, { isOnline: () => false });
    unreachable = true;
    for (const res of held.splice(0)) res.destroy();
    holding = false;
    await pass(2 * MINUTE_MS);
    expect(await gate("arena")).toMatchObject({ state: "open" });

    Object.assign(net, { isOnline: () => true });
    unreachable = false;
    waits.length = 0;
    await pass(MINUTE_MS);
    expect(await gate("arena")).toEqual({ state: "closed", reason: null });
    expect(waits).toHaveLength(SAVES);
  });

  it("pauses the source again when it fails", async () => {
    await pauseThenProbe("cosmos");
    answerHeld(500);
    await pass(9 * MINUTE_MS);
    expect(await gate("cosmos")).toEqual({
      state: "open",
      reason: "transient_failures",
    });
    expect(waits).toHaveLength(1);
  });

  it("leaves nothing blocked when Pond stops while it runs", async () => {
    const { $raw } = await getDb();
    const at = Date.now();
    $raw
      .prepare(
        `INSERT INTO source_gates (source, state, reason, retry_at, updated_at)
        VALUES ('reddit', 'open', 'rate_limit', ?, ?)`,
      )
      .run(at - 1, at);
    claimSourceProbe($raw, "reddit", "stopped", at + 20 * MINUTE_MS, at);

    await reinitializeReconciler();
    pauseEndsAt = at;
    await queueSaves("reddit");
    await pass(MINUTE_MS);
    expect(waits).toHaveLength(SAVES);
  });
});
