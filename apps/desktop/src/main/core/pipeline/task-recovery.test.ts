import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANCEL_REASON, OPS, saves, tasks } from "@pond/schema/db";
import type { ConnectedAccount, Op, Source } from "@pond/schema/db";
import { syncConfigFor } from "@pond/schema/sources";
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
import { invalidatePrefs } from "../prefs";
import { createAccount, getAccountSync } from "../sync/accounts";
import {
  AuthRequiredError,
  RateLimitedError,
  TransientError,
} from "./extractors/errors";
import { fetchHtml } from "./extractors/sources/web-fetch";
import {
  createRetryGeneration,
  retryStrandedCompleteSaves,
  setQueueGenerationPaused,
} from "./queue-generations";
import {
  acquire,
  markAtRisk,
  pauseSource,
  report,
  resumeSource,
  sourcePausedUntil,
} from "./rate-governor";
import {
  cancelSaveIngest,
  kickReconciler,
  resumeReconcilerAfterSuspend,
  startReconciler,
  suspendReconciler,
} from "./reconciler";
import { POLL_INTERVAL_MS, WORKERS } from "./reconciler-config";
import {
  claimSourceProbe,
  noteDurableSourceFailure,
  noteDurableSourceSuccess,
  recordSourceRequest,
  stopSourceForSignIn,
  transitionSourceGate,
  withSourceTaskLease,
} from "./source-admission";
import { maxAttemptsFor } from "./specs";
import {
  claimDueTasks,
  recoverExpiredLeases,
  sweepOrphanTasks,
  TASK_LEASE_MS,
} from "./task-queue";
import {
  handleFailure,
  markDone,
  sweepSettledIngestingSaves,
} from "./task-settlement";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedFailedSave(id: string): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'web', ?, ?, 'failed')`,
    )
    .run(id, id, `https://example.com/${id}`);
  $raw
    .prepare(
      `INSERT INTO tasks (
        id, save_id, source, op, status, max_attempts, last_error
      ) VALUES (?, ?, 'web', 'harvest_metadata', 'dead', 5, 'network failed')`,
    )
    .run(`task-${id}`, id);
}

async function seedStrandedCompleteSave(
  id: string,
  files: ReadonlyArray<{ path: string }>,
): Promise<void> {
  await seedFailedSave(id);
  const { $raw } = await getDb();
  $raw
    .prepare(
      `UPDATE saves
      SET status = 'complete', ingest_completed_at = NULL, files = ?
      WHERE id = ?`,
    )
    .run(JSON.stringify(files), id);
  $raw.prepare("UPDATE tasks SET max_attempts = 1 WHERE save_id = ?").run(id);
}

function claim() {
  return claimDueTasks({
    owner: "test",
    limit: 1,
    availableInteractive: 0,
    availableBackground: 1,
    availableByOp: { harvest_metadata: 1 },
  });
}

function claimHarvests(limit: number) {
  return claimDueTasks({
    owner: "test",
    limit,
    availableInteractive: 0,
    availableBackground: limit,
    availableByOp: { harvest_metadata: limit },
  });
}

async function gate(source: Source) {
  return (await getDb()).$raw
    .prepare("SELECT state, reason FROM source_gates WHERE source = ?")
    .get(source);
}

describe.skipIf(!nativeSqliteAvailable())("download recovery", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-task-recovery-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Recovery.pond"));
  });

  afterEach(() => {
    closeDb();
    vi.useRealTimers();
    vi.restoreAllMocks();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("reopens a source once a download succeeds after its bot check pause", async () => {
    const { $raw } = await getDb();
    markAtRisk("tiktok", "challenge");
    await vi.waitFor(async () =>
      expect(await gate("tiktok")).toEqual({
        state: "open",
        reason: "at_risk",
      }),
    );
    expect(sourcePausedUntil("tiktok")).toBeGreaterThan(Date.now());

    const later = Date.now() + 31 * 60_000;
    vi.useFakeTimers({ toFake: ["Date"], now: later });
    expect(sourcePausedUntil("tiktok")).toBe(0);
    expect(
      claimSourceProbe($raw, "tiktok", "probe", later + 60_000, later),
    ).toBe(true);
    withSourceTaskLease("probe", () => report("tiktok", { ok: true }));
    await vi.waitFor(async () =>
      expect(await gate("tiktok")).toEqual({ state: "closed", reason: null }),
    );
  });

  it("keeps retries queued until a failed Save receives a worker", async () => {
    await seedFailedSave("first");
    await seedFailedSave("second");
    expect((await createRetryGeneration()).queued).toBe(2);

    await sweepOrphanTasks();
    const { $raw } = await getDb();
    expect($raw.prepare("SELECT status FROM tasks").all()).toEqual([
      { status: "pending" },
      { status: "pending" },
    ]);

    const claimed = await claim();
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.status).toBe("running");
    expect(
      $raw.prepare("SELECT status FROM saves ORDER BY status").all(),
    ).toEqual([{ status: "failed" }, { status: "ingesting" }]);
  });

  it("claims never-attempted work before earlier retries", async () => {
    const { $raw } = await getDb();
    const at = Date.now();
    const insertSave = $raw.prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'twitter', ?, ?, 'ingesting')`,
    );
    insertSave.run("fresh", "fresh", "https://x.com/a/status/1");
    insertSave.run("retry", "retry", "https://x.com/a/status/2");
    const insertTask = $raw.prepare(
      `INSERT INTO tasks (
        id, save_id, source, op, status, attempts, max_attempts,
        deferred_reason, next_run_at, created_at
      ) VALUES (?, ?, 'twitter', 'capture_tweet', 'deferred', ?, 4, 'retry_backoff', ?, ?)`,
    );
    insertTask.run("task-retry", "retry", 3, at - 5000, at - 10_000);
    insertTask.run("task-fresh", "fresh", 0, at - 1000, at - 9000);

    const claimed = await claimDueTasks({
      owner: "test",
      limit: 1,
      availableInteractive: 0,
      availableBackground: 1,
      availableByOp: { capture_tweet: 1 },
    });

    expect(claimed.map((task) => task.saveId)).toEqual(["fresh"]);
  });

  it("fails a Save whose task keeps crashing Pond", async () => {
    await seedFailedSave("crash");
    const retry = await createRetryGeneration(["crash"]);
    const { $raw } = await getDb();
    const task = $raw.prepare(
      "SELECT status, attempts, lease_token AS leaseToken FROM tasks",
    );

    for (let crash = 1; crash <= 5; crash++) {
      $raw.prepare("UPDATE tasks SET next_run_at = 0").run();
      expect(await claim()).toHaveLength(1);
      expect(await recoverExpiredLeases()).toBe(0);
      const restart = new Date(Date.now() + TASK_LEASE_MS + 1000);
      expect(await recoverExpiredLeases(restart)).toBe(1);
      expect(task.get()).toEqual({
        status: crash < 5 ? "deferred" : "dead",
        attempts: crash,
        leaseToken: null,
      });
    }

    $raw.prepare("UPDATE tasks SET next_run_at = 0").run();
    expect(await claim()).toEqual([]);
    expect($raw.prepare("SELECT status FROM saves").get()).toEqual({
      status: "failed",
    });
    expect(
      $raw
        .prepare("SELECT status FROM queue_generations WHERE id = ?")
        .get(retry.generationId),
    ).toEqual({ status: "done" });
  });

  it("preserves paused retries and removes unrelated orphan tasks", async () => {
    await seedFailedSave("retry");
    const retry = await createRetryGeneration(["retry"]);
    if (!retry.generationId) throw new Error("missing retry generation");
    await setQueueGenerationPaused(retry.generationId, true);
    await seedFailedSave("orphan");
    const { $raw } = await getDb();
    $raw
      .prepare("UPDATE tasks SET status = 'pending' WHERE save_id = 'orphan'")
      .run();

    await sweepOrphanTasks();
    expect(await claim()).toEqual([]);
    expect(
      $raw.prepare("SELECT id, status FROM tasks ORDER BY id").all(),
    ).toEqual([
      { id: "task-orphan", status: "dead" },
      { id: "task-retry", status: "pending" },
    ]);

    await setQueueGenerationPaused(retry.generationId, false);
    expect((await claim()).map((task) => task.saveId)).toEqual(["retry"]);
  });

  it("retries complete Saves whose last ingest died before finalize", async () => {
    await seedStrandedCompleteSave("stranded", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("finished", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("cancelled", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("trashed", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("archive-only", [{ path: "page.html" }]);
    const { $raw } = await getDb();
    $raw.exec(`
      UPDATE saves SET ingest_completed_at = 1 WHERE id = 'finished';
      UPDATE saves SET deleted_at = 1 WHERE id = 'trashed';
      UPDATE tasks SET op = 'archive_page' WHERE save_id = 'archive-only';
    `);
    $raw
      .prepare("UPDATE tasks SET last_error = ? WHERE save_id = 'cancelled'")
      .run(CANCEL_REASON);

    expect(await retryStrandedCompleteSaves()).toBe(1);
    expect(await retryStrandedCompleteSaves()).toBe(0);
    await sweepOrphanTasks();

    expect((await claimHarvests(5)).map((task) => task.saveId)).toEqual([
      "stranded",
    ]);
  });

  it("leaves complete Saves whose media is gone to a retry you ask for", async () => {
    await seedStrandedCompleteSave("gone", [{ path: "page.html" }]);
    const { $raw } = await getDb();
    $raw.exec(`
      UPDATE tasks
      SET
        op = 'fetch_blobs',
        last_error = 'TerminalError: fetch-blobs: 1/1 media permanently unavailable'
    `);

    expect(await retryStrandedCompleteSaves()).toBe(0);
    expect((await createRetryGeneration(["gone"])).queued).toBe(1);
  });

  it("stops retrying a complete Save that is still rate limited days later", async () => {
    await seedStrandedCompleteSave("limited", [{ path: "page.html" }]);
    expect(await retryStrandedCompleteSaves()).toBe(1);
    const { $raw } = await getDb();
    const state = () =>
      $raw
        .prepare(
          `SELECT status, ingest_completed_at IS NOT NULL AS finished
          FROM saves`,
        )
        .get();

    const [first] = await claim();
    if (!first) throw new Error("expected a harvest to claim");
    expect(await handleFailure(first, new RateLimitedError(1))).toMatchObject({
      outcome: "deferred",
      recordedAttempts: 0,
    });
    expect(state()).toEqual({ status: "ingesting", finished: 0 });

    $raw.exec(`
      UPDATE queue_generations SET created_at = created_at - 4 * 86400000;
      UPDATE tasks SET next_run_at = 0, status = 'pending';
      DELETE FROM source_gates;
    `);
    const [later] = await claim();
    if (!later) throw new Error("expected a harvest to claim again");
    expect((await handleFailure(later, new RateLimitedError(1))).outcome).toBe(
      "dead",
    );
    expect(state()).toEqual({ status: "complete", finished: 1 });
    expect(await retryStrandedCompleteSaves()).toBe(0);
  });

  it("reaches stranded complete Saves from Retry Failed", async () => {
    await seedStrandedCompleteSave("stranded", []);
    expect((await createRetryGeneration(["stranded"])).queued).toBe(1);
    expect((await claim()).map((task) => task.saveId)).toEqual(["stranded"]);
  });

  it("keeps a reopened Save complete when its retry fails and it still has files", async () => {
    await seedStrandedCompleteSave("with-files", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("without-files", []);
    expect(await retryStrandedCompleteSaves()).toBe(2);

    for (const task of await claimHarvests(2)) {
      expect((await handleFailure(task, new Error("gone"))).outcome).toBe(
        "dead",
      );
    }

    const { $raw } = await getDb();
    expect(
      $raw
        .prepare(
          `SELECT id, status, ingest_completed_at IS NOT NULL AS finished
          FROM saves ORDER BY id`,
        )
        .all(),
    ).toEqual([
      { id: "with-files", status: "complete", finished: 1 },
      { id: "without-files", status: "failed", finished: 0 },
    ]);
    expect(await retryStrandedCompleteSaves()).toBe(0);
  });

  it("keeps a reopened Save complete when a crash interrupts its failed retry", async () => {
    await seedStrandedCompleteSave("with-files", [{ path: "page.html" }]);
    await seedStrandedCompleteSave("without-files", []);
    expect(await retryStrandedCompleteSaves()).toBe(2);
    const { $raw } = await getDb();
    $raw.exec("UPDATE tasks SET status = 'dead', last_error = 'gone'");

    await sweepSettledIngestingSaves();

    expect(
      $raw
        .prepare(
          `SELECT id, status, ingest_completed_at IS NOT NULL AS finished
          FROM saves ORDER BY id`,
        )
        .all(),
    ).toEqual([
      { id: "with-files", status: "complete", finished: 1 },
      { id: "without-files", status: "failed", finished: 0 },
    ]);
    expect(await retryStrandedCompleteSaves()).toBe(0);
  });

  it("settles Saves a crash left ingesting after their tasks settled", async () => {
    const { $raw } = await getDb();
    const insertSave = $raw.prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'web', ?, ?, 'ingesting')`,
    );
    const insertTask = $raw.prepare(
      `INSERT INTO tasks (id, save_id, source, op, status, max_attempts)
      VALUES (?, ?, 'web', ?, ?, 5)`,
    );
    const seed = (id: string, ops: Record<string, string>) => {
      insertSave.run(id, id, `https://example.com/${id}`);
      for (const [op, status] of Object.entries(ops)) {
        insertTask.run(`${id}:${op}`, id, op, status);
      }
    };
    seed("all-done", { harvest_metadata: "done", finalize: "done" });
    seed("dead-first", {
      harvest_metadata: "done",
      fetch_blobs: "dead",
      finalize: "pending",
    });
    seed("work-left", { harvest_metadata: "pending", finalize: "dead" });
    seed("signed-out", { harvest_metadata: "blocked", finalize: "pending" });
    seed("running", { harvest_metadata: "running", finalize: "dead" });

    await sweepSettledIngestingSaves();

    expect(
      $raw.prepare("SELECT id, status FROM saves ORDER BY id").all(),
    ).toEqual([
      { id: "all-done", status: "complete" },
      { id: "dead-first", status: "failed" },
      { id: "running", status: "ingesting" },
      { id: "signed-out", status: "ingesting" },
      { id: "work-left", status: "ingesting" },
    ]);
    expect(
      $raw
        .prepare(
          "SELECT status, last_error AS lastError FROM tasks WHERE id = 'dead-first:finalize'",
        )
        .get(),
    ).toEqual({ status: "dead", lastError: "blocked by failed fetch_blobs" });
  });

  it("retries blocked and failed tasks for Saves still marked as ingesting", async () => {
    await seedFailedSave("blocked");
    await seedFailedSave("partial");
    await seedFailedSave("cancelled");
    const { $raw } = await getDb();
    $raw.prepare("UPDATE saves SET status = 'ingesting'").run();
    $raw
      .prepare("UPDATE tasks SET status = 'blocked' WHERE save_id = 'blocked'")
      .run();
    $raw
      .prepare(
        "UPDATE tasks SET status = 'cancelled' WHERE save_id = 'cancelled'",
      )
      .run();

    expect((await createRetryGeneration()).queued).toBe(2);
    expect(
      $raw.prepare("SELECT id, status FROM tasks ORDER BY id").all(),
    ).toEqual([
      { id: "task-blocked", status: "pending" },
      { id: "task-cancelled", status: "cancelled" },
      { id: "task-partial", status: "pending" },
    ]);
    expect(await claim()).toHaveLength(1);
  });

  it("moves pending and deferred tasks out of a paused batch when a Save is retried", async () => {
    await seedFailedSave("paused-save");
    const { $raw } = await getDb();
    $raw
      .prepare(
        "INSERT INTO queue_generations (id, kind, status) VALUES ('old-batch', 'refresh', 'paused')",
      )
      .run();
    $raw.prepare("UPDATE saves SET status = 'ingesting'").run();
    $raw
      .prepare(
        "UPDATE tasks SET status = 'blocked', generation_id = 'old-batch'",
      )
      .run();
    $raw
      .prepare(
        `INSERT INTO tasks (id, save_id, source, op, status, generation_id)
      VALUES
        ('media', 'paused-save', 'web', 'fetch_blobs', 'pending', 'old-batch'),
        ('poster', 'paused-save', 'web', 'ensure_poster', 'deferred', 'old-batch')`,
      )
      .run();

    const retried = await createRetryGeneration(["paused-save"]);
    expect(retried.queued).toBe(1);
    expect(
      $raw.prepare("SELECT generation_id, status FROM tasks").all(),
    ).toEqual([
      { generation_id: retried.generationId, status: "pending" },
      { generation_id: retried.generationId, status: "pending" },
      { generation_id: retried.generationId, status: "pending" },
    ]);
    const [harvest] = await claim();
    if (!harvest) throw new Error("harvest was not claimed");
    expect(await markDone(harvest)).toBe(true);
    const next = await claimDueTasks({
      owner: "test",
      limit: 1,
      availableInteractive: 0,
      availableBackground: 1,
      availableByOp: { fetch_blobs: 1 },
    });
    expect(next.map((task) => task.id)).toEqual(["media"]);
  });

  it.each([
    { status: "done", error: null },
    { status: "running", error: null },
    { status: "cancelled", error: null },
    { status: "dead", error: CANCEL_REASON },
    { status: "pending", error: CANCEL_REASON },
  ])(
    "preserves a $status peer with error $error during explicit retry",
    async ({ status, error }) => {
      await seedFailedSave("retry");
      const { $raw } = await getDb();
      $raw
        .prepare(
          "INSERT INTO queue_generations (id, kind, status) VALUES ('old-batch', 'refresh', 'paused')",
        )
        .run();
      $raw
        .prepare(
          `INSERT INTO tasks (id, save_id, source, op, status, last_error, generation_id)
      VALUES ('preserved', 'retry', 'web', 'fetch_blobs', ?, ?, 'old-batch')`,
        )
        .run(status, error);

      expect((await createRetryGeneration(["retry"])).queued).toBe(1);
      expect(
        $raw
          .prepare(
            "SELECT status, last_error, generation_id FROM tasks WHERE id = 'preserved'",
          )
          .get(),
      ).toEqual({
        status,
        last_error: error,
        generation_id: "old-batch",
      });
    },
  );

  it("admits the recovery probe request and blocks other source requests", async () => {
    const { $raw } = await getDb();
    const at = Date.now();
    $raw
      .prepare(
        `INSERT INTO source_gates (source, state, reason, retry_at, updated_at)
      VALUES ('twitter', 'open', 'transient_failures', ?, ?)`,
      )
      .run(at - 1, at);
    expect(claimSourceProbe($raw, "twitter", "probe", at + 60_000, at)).toBe(
      true,
    );

    expect((await recordSourceRequest("twitter")).admitted).toBe(false);
    await withSourceTaskLease("probe", async () => {
      await Promise.resolve();
      expect((await recordSourceRequest("twitter")).admitted).toBe(true);
      expect(
        (
          await withSourceTaskLease("other", () =>
            recordSourceRequest("twitter"),
          )
        ).admitted,
      ).toBe(false);
    });
    expect((await recordSourceRequest("twitter")).admitted).toBe(false);
    expect(
      $raw.prepare("SELECT COUNT(*) AS count FROM source_request_ledger").get(),
    ).toEqual({ count: 1 });
    $raw
      .prepare(
        `INSERT INTO source_request_ledger (source, requested_at, permits)
      VALUES ('twitter', ?, ?)`,
      )
      .run(at, syncConfigFor("twitter").rate.maxPerHour);
    expect(
      await withSourceTaskLease("probe", () => recordSourceRequest("twitter")),
    ).toMatchObject({ admitted: false, reason: "source_budget" });
  });

  describe("source breaker", () => {
    const breaker = { threshold: 3, windowMs: 60_000, openMs: 600_000 };

    async function tripBreaker() {
      for (let failure = 0; failure < breaker.threshold; failure += 1) {
        await noteDurableSourceFailure("twitter", `failed-${failure}`, breaker);
      }
      expect(await gate("twitter")).toEqual({
        state: "open",
        reason: "transient_failures",
      });
    }

    async function startProbe() {
      await tripBreaker();
      const { $raw } = await getDb();
      const at = Date.now() + breaker.openMs + 1;
      expect(claimSourceProbe($raw, "twitter", "probe", at + 60_000, at)).toBe(
        true,
      );
    }

    it("stays open when requests already in flight settle", async () => {
      await tripBreaker();

      await noteDurableSourceSuccess("twitter", "in-flight");
      await noteDurableSourceSuccess("twitter", null);
      await noteDurableSourceFailure("twitter", "in-flight", breaker);

      expect(await gate("twitter")).toMatchObject({ state: "open" });
    });

    it("ignores results from requests other than the probe", async () => {
      await startProbe();

      await noteDurableSourceSuccess("twitter", "in-flight");
      await noteDurableSourceSuccess("twitter", null);
      await noteDurableSourceFailure("twitter", "in-flight", breaker);

      expect(await gate("twitter")).toMatchObject({ state: "half_open" });
    });

    it("closes when the probe succeeds", async () => {
      await startProbe();
      await noteDurableSourceSuccess("twitter", "probe");
      expect(await gate("twitter")).toEqual({ state: "closed", reason: null });
    });

    it("reopens when the probe fails", async () => {
      await startProbe();
      await noteDurableSourceFailure("twitter", "probe", breaker);
      expect(await gate("twitter")).toEqual({
        state: "open",
        reason: "transient_failures",
      });
      expect((await recordSourceRequest("twitter")).admitted).toBe(false);
    });

    it("recognizes a request made inside the probe task", async () => {
      await startProbe();

      withSourceTaskLease("in-flight", () => report("twitter", { ok: true }));
      await getDb();
      expect(await gate("twitter")).toMatchObject({ state: "half_open" });

      withSourceTaskLease("probe", () => report("twitter", { ok: true }));
      await vi.waitFor(async () =>
        expect(await gate("twitter")).toMatchObject({ state: "closed" }),
      );
    });
  });
});

describe.skipIf(!nativeSqliteAvailable())("source sign-in stop", () => {
  let directory = "";
  let account: ConnectedAccount;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-sign-in-stop-"));
    app.setPath("userData", directory);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(directory, "Sign In Stop.pond"));
    account = await createAccount({ source: "instagram", id: "instagram" });
  });

  beforeEach(async () => {
    (await getDb()).$raw.exec(
      `DELETE FROM saves;
      DELETE FROM queue_generations;
      DELETE FROM source_gates;
      DELETE FROM source_request_ledger;`,
    );
  });

  afterAll(async () => {
    closeDb();
    (await getGlobalDb()).$raw.close();
    vi.restoreAllMocks();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  async function seed(id: string, source: Source, order: number) {
    const { $raw } = await getDb();
    $raw
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status, account_id)
      VALUES (?, ?, ?, ?, 'ingesting', ?)`,
      )
      .run(
        id,
        source,
        id,
        `https://example.com/${id}`,
        source === "instagram" ? account.id : null,
      );
    $raw
      .prepare(
        `INSERT INTO tasks (
        id, save_id, source, op, status, max_attempts, next_run_at, created_at
      ) VALUES (?, ?, ?, 'harvest_metadata', 'pending', 5, 0, ?)`,
      )
      .run(`task-${id}`, id, source, order);
  }

  async function failFirstInstagramHarvest() {
    await seed("instagram-1", "instagram", 1);
    await seed("instagram-2", "instagram", 2);
    await seed("instagram-3", "instagram", 3);
    await seed("twitter-1", "twitter", 4);
    const [first] = await claimHarvests(1);
    if (!first) {
      throw new Error("no harvest was claimed");
    }
    expect(first.saveId).toBe("instagram-1");
    return handleFailure(
      first,
      new AuthRequiredError(
        "Connect Instagram with the Pond extension",
        "instagram",
      ),
    );
  }

  it("parks every queued request for the source after one sign-in failure while other sources keep running", async () => {
    expect((await failFirstInstagramHarvest()).outcome).toBe("blocked");

    expect((await claimHarvests(4)).map((task) => task.saveId)).toEqual([
      "twitter-1",
    ]);
    expect(
      (await getDb()).$raw
        .prepare(
          "SELECT save_id, status, deferred_reason FROM tasks WHERE source = 'instagram' ORDER BY save_id",
        )
        .all(),
    ).toEqual([
      { save_id: "instagram-1", status: "blocked", deferred_reason: null },
      {
        save_id: "instagram-2",
        status: "deferred",
        deferred_reason: "auth_required",
      },
      {
        save_id: "instagram-3",
        status: "deferred",
        deferred_reason: "auth_required",
      },
    ]);
    expect(await gate("instagram")).toEqual({
      state: "open",
      reason: "auth_required",
    });
    expect((await getAccountSync(account.id)).lastError).toBe("auth_required");
  });

  it("keeps the stop through successes and backoffs, and refuses requests without waiting", async () => {
    await stopSourceForSignIn("instagram");
    await noteDurableSourceSuccess("instagram", null);
    await noteDurableSourceFailure("instagram", null, {
      threshold: 3,
      windowMs: 60_000,
      openMs: 600_000,
    });
    await transitionSourceGate({
      source: "instagram",
      state: "open",
      reason: "rate_limit",
      retryAt: Date.now() + 60_000,
    });

    expect(await gate("instagram")).toEqual({
      state: "open",
      reason: "auth_required",
    });
    expect(await recordSourceRequest("instagram")).toMatchObject({
      admitted: false,
      reason: "auth_required",
    });
    await expect(acquire("instagram")).rejects.toBeInstanceOf(
      AuthRequiredError,
    );
  });

  it("lifts the stop and requeues parked requests when you retry", async () => {
    await failFirstInstagramHarvest();

    expect((await createRetryGeneration(["instagram-1"])).queued).toBe(1);
    expect(await gate("instagram")).toEqual({ state: "closed", reason: null });
    expect((await claimHarvests(4)).map((task) => task.saveId).sort()).toEqual([
      "instagram-1",
      "instagram-2",
      "instagram-3",
      "twitter-1",
    ]);
  });

  it("keeps the stop for a retry that leaves sign-in to the session", async () => {
    await failFirstInstagramHarvest();

    await createRetryGeneration(["instagram-1"], { liftAuthStop: false });
    expect(await gate("instagram")).toEqual({
      state: "open",
      reason: "auth_required",
    });
    expect((await claimHarvests(4)).map((task) => task.saveId)).toEqual([
      "twitter-1",
    ]);
  });
});

const MINUTE_MS = 60_000;
const DOWNLOADS = [
  "harvest_metadata",
  "fetch_blobs",
  "archive_page",
  "fetch_video_ytdlp",
] as const;

/** `drops` counts the times open requests were cut off. */
const network = { online: true, reachable: true, drops: 0, slowMs: 0 };
const deadSites = new Set<string>();
let runs: Array<{ saveId: string; at: number }> = [];

async function request(saveId: string): Promise<Response> {
  runs.push({ saveId, at: Date.now() });
  const { reachable, drops } = network;
  if (reachable && network.slowMs > 0) {
    await new Promise((resolve) => {
      setTimeout(resolve, network.slowMs);
    });
  }
  if (!reachable || network.drops > drops || deadSites.has(saveId))
    throw new TransientError("site unreachable");
  return new Response("<title>Saved</title>");
}

/** Every download asks for its page the way a web Save does, so an answer means the same here as in Pond. */
async function download(saveId: string): Promise<void> {
  await fetchHtml(`https://${saveId}.example.com/`, () => request(saveId));
}

function setConnected(connected: boolean): void {
  network.online = connected;
  network.reachable = connected;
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

describe.skipIf(!nativeSqliteAvailable())("downloads while offline", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-offline-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Offline.pond"));
    await getDb();
    /** The queue loads this, and `sharp` with it, on its first run. */
    await import("../split-save");
    for (const op of OPS) Object.assign(WORKERS, { [op]: download });
    Object.assign(WORKERS, { render_text_cover: async () => {} });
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
    /** Lets the poll notice the connection. */
    await advance(POLL_INTERVAL_MS);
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

  it("starts within a poll of reconnecting after an outage, with every attempt left", async () => {
    setConnected(false);
    for (const op of DOWNLOADS) await queue(op, op);
    await advance(20 * MINUTE_MS);
    for (const op of DOWNLOADS) {
      expect(await taskOf(op)).toEqual({ status: "pending", attempts: 0 });
    }
    /** Each download is tried at most once per 15-minute retest. */
    expect(runs.length).toBeLessThanOrEqual(4 * 2);

    runs = [];
    setConnected(true);
    await advance(POLL_INTERVAL_MS);
    for (const op of DOWNLOADS) {
      expect(runsOf(op)).toBe(1);
      expect(await taskOf(op)).toEqual({ status: "done", attempts: 1 });
    }
  });

  it("backs off and gives up on a site that is down while online", async () => {
    network.reachable = false;
    await queue("fetch_avatar", "fetch_avatar");
    await queue("archive_page", "archive_page");
    await advance(MINUTE_MS);
    expect(await taskOf("archive_page")).toEqual({
      status: "deferred",
      attempts: 1,
    });
    await advance(16 * MINUTE_MS);
    expect(runsOf("fetch_avatar")).toBe(maxAttemptsFor("fetch_avatar"));
    expect(runsOf("archive_page")).toBe(maxAttemptsFor("archive_page"));
  });

  it("does not count an outage against the Source", async () => {
    setConnected(false);
    for (const id of ["a", "b", "c", "d"]) {
      await queue(id, "harvest_metadata", "youtube");
    }
    await advance(MINUTE_MS);
    const { $raw } = await getDb();
    expect($raw.prepare("SELECT * FROM source_gates").all()).toEqual([]);
    /** Requests that never left this computer would otherwise use up the Source's budget. */
    expect(runs.length).toBeLessThanOrEqual(4);
  });

  it("keeps finishing work that needs no connection", async () => {
    setConnected(false);
    await queue("media", "fetch_blobs");
    await advance(POLL_INTERVAL_MS);
    await queue("cover", "render_text_cover");
    await advance(POLL_INTERVAL_MS);
    expect((await taskOf("cover"))?.status).toBe("done");
    expect((await taskOf("media"))?.status).toBe("pending");
  });

  it("leaves paused and cancelled work alone when the connection returns", async () => {
    setConnected(false);
    await queue("paused", "fetch_blobs", "tumblr");
    await queue("cancelled", "fetch_blobs");
    await advance(MINUTE_MS);
    await pauseSource("tumblr");
    await cancelSaveIngest("cancelled");
    runs = [];
    setConnected(true);
    await advance(MINUTE_MS);
    expect(runs).toEqual([]);
    expect((await taskOf("cancelled"))?.status).toBe("cancelled");
    await resumeSource("tumblr");
    await advance(POLL_INTERVAL_MS);
    expect(runsOf("paused")).toBe(1);
  });

  it("survives a connection that keeps dropping", async () => {
    await queue("flaky", "archive_page");
    network.slowMs = 10_000;
    for (let i = 0; i < 20; i += 1) {
      await advance(7000);
      setConnected(false);
      await advance(6000);
      setConnected(true);
    }
    /** At most one try for each time the connection came back, and three for each time it was lost. */
    expect(runs.length).toBeLessThanOrEqual(80);
    expect((await taskOf("flaky"))?.attempts).toBe(0);
    await advance(20_000);
    expect(await taskOf("flaky")).toEqual({ status: "done", attempts: 1 });
  });

  it("does not count a download that sleep cut off", async () => {
    network.slowMs = 10_000;
    await queue("asleep", "fetch_blobs");
    await advance(POLL_INTERVAL_MS);
    await suspendReconciler();
    network.drops += 1;
    await resumeReconcilerAfterSuspend();
    await advance(20_000);
    expect(await taskOf("asleep")).toEqual({ status: "done", attempts: 1 });
  });

  it("keeps downloading when the system wrongly reports no connection", async () => {
    network.online = false;
    await advance(POLL_INTERVAL_MS);
    await queue("works", "harvest_metadata", "youtube");
    await advance(POLL_INTERVAL_MS);
    expect((await taskOf("works"))?.status).toBe("done");

    network.reachable = false;
    await queue("down", "harvest_metadata");
    await advance(MINUTE_MS);
    expect(await taskOf("down")).toEqual({ status: "deferred", attempts: 1 });
    network.reachable = true;
    await queue("next", "fetch_blobs");
    await advance(POLL_INTERVAL_MS);
    expect((await taskOf("next"))?.status).toBe("done");
  });

  it("gives up on a dead link beside other web Saves when the system wrongly reports no connection", async () => {
    network.online = false;
    network.slowMs = 2000;
    deadSites.add("dead");
    await advance(POLL_INTERVAL_MS);
    await queue("dead", "archive_page");
    for (let i = 0; i < 12; i += 1) await queue(`works${i}`, "archive_page");
    await advance(MINUTE_MS);
    expect(runs.filter((run) => run.saveId !== "dead")).toHaveLength(12);
    await advance(16 * MINUTE_MS);
    /** A Save finishes without an archive that gave up. */
    expect(await taskOf("dead")).toEqual({
      status: "done",
      attempts: maxAttemptsFor("archive_page"),
    });
  });

  it("does not take an answer from this computer as a connection", async () => {
    setConnected(false);
    await advance(POLL_INTERVAL_MS);
    await queue("offline", "archive_page");
    await fetchHtml("http://localhost:3000/", async () => new Response("dev"));
    await advance(20 * MINUTE_MS);
    expect(await taskOf("offline")).toEqual({ status: "pending", attempts: 0 });
  });

  it("still backs off when the clock moves back after an outage", async () => {
    setConnected(false);
    await advance(MINUTE_MS);
    vi.setSystemTime(Date.now() - 60 * MINUTE_MS);
    setConnected(true);
    network.reachable = false;
    await queue("down", "archive_page");
    await advance(MINUTE_MS);
    expect(await taskOf("down")).toEqual({ status: "deferred", attempts: 1 });
    expect(runsOf("down")).toBe(1);
  });
});
