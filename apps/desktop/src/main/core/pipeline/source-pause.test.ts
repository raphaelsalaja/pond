import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Op, Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { skipsPausedSource, subscribeToSyncStatus } from "../sync/sync-status";
import type { SyncStatusUpdate } from "../sync/sync-status";
import {
  loadManualPauses,
  pauseAll,
  pauseSource,
  resumeAll,
  resumeSource,
  setSourceCooldown,
  sourcePausedUntil,
} from "./rate-governor";
import { cancelSavesIngest } from "./reconciler";
import { resumeStoppedSaves } from "./resume-stopped";
import { claimDueTasks } from "./task-queue";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seed(
  id: string,
  source: Source,
  op: Op = "harvest_metadata",
): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, ?, ?, ?, 'ingesting')`,
    )
    .run(id, source, id, `https://example.com/${id}`);
  $raw
    .prepare(
      `INSERT INTO tasks (id, save_id, source, op, status, next_run_at, created_at)
      VALUES (?, ?, ?, ?, 'pending', 0, 0)`,
    )
    .run(`task-${id}`, id, source, op);
}

async function claim(op: Op = "harvest_metadata"): Promise<Array<string>> {
  const claimed = await claimDueTasks({
    owner: "test",
    limit: 5,
    availableInteractive: 5,
    availableBackground: 5,
    availableByOp: { [op]: 5 },
  });
  return claimed.map((task) => task.saveId);
}

async function gate(source: Source) {
  return (await getDb()).$raw
    .prepare("SELECT state, reason FROM source_gates WHERE source = ?")
    .get(source);
}

describe.skipIf(!nativeSqliteAvailable())("pausing a source", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-source-pause-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Pause.pond"));
  });

  afterEach(async () => {
    /* Once for the pause, once for the cooldown under it. */
    await resumeSource("instagram");
    await resumeSource("instagram");
    closeDb();
    invalidatePaths();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("lets other sources go first, then picks the paused one up again", async () => {
    await seed("paused", "instagram");
    await seed("other", "tiktok");
    await pauseSource("instagram");

    expect(await claim()).toEqual(["other"]);

    await resumeSource("instagram");
    expect(await claim()).toEqual(["paused"]);
  });

  it("wakes downloads an earlier version parked for good", async () => {
    await seed("parked", "instagram");
    await pauseSource("instagram");
    const { $raw } = await getDb();
    $raw
      .prepare(
        `UPDATE tasks
        SET status = 'deferred', deferred_reason = 'source_paused', next_run_at = ?`,
      )
      .run(Number.MAX_SAFE_INTEGER);

    await resumeSource("instagram");
    expect(await claim()).toEqual(["parked"]);
  });

  it("holds media downloads back too", async () => {
    await seed("video", "instagram", "fetch_video_ytdlp");
    await pauseSource("instagram");
    expect(await claim("fetch_video_ytdlp")).toEqual([]);
    await resumeSource("instagram");
    expect(await claim("fetch_video_ytdlp")).toEqual(["video"]);
  });

  it("stays paused through a rate limit, which still holds after resuming", async () => {
    await seed("limited", "instagram");
    await pauseSource("instagram");
    setSourceCooldown("instagram", 60_000);
    expect(await gate("instagram")).toEqual({
      state: "paused",
      reason: "manual",
    });

    await resumeSource("instagram");
    expect(await gate("instagram")).toEqual({
      state: "open",
      reason: "rate_limit",
    });
    expect(await claim()).toEqual([]);
  });

  it("is still paused after a restart, and only in the Library it belongs to", async () => {
    await pauseSource("instagram");
    closeDb();
    invalidatePaths();
    resolvePaths(join(directory, "Other.pond"));
    await loadManualPauses();
    expect(sourcePausedUntil("instagram")).toBe(0);

    closeDb();
    invalidatePaths();
    resolvePaths(join(directory, "Pause.pond"));
    await loadManualPauses();
    expect(sourcePausedUntil("instagram")).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("survives pausing and resuming every source", async () => {
    await seed("paused", "instagram");
    await seed("other", "tiktok");
    await pauseSource("instagram");
    await pauseAll();
    expect(await claim()).toEqual([]);

    await resumeAll();
    expect(await claim()).toEqual(["other"]);
  });

  it("leaves a canceled download waiting when it resumes before its source", async () => {
    await seed("canceled", "instagram");
    await pauseSource("instagram");
    expect(await cancelSavesIngest(["canceled"])).toBe(1);

    expect(await resumeStoppedSaves(["canceled"])).toBe(1);
    const { $raw } = await getDb();
    expect(
      $raw.prepare("SELECT status, deferred_reason FROM tasks").all(),
    ).toEqual([{ status: "pending", deferred_reason: null }]);
    expect(await claim()).toEqual([]);

    await resumeSource("instagram");
    expect(await claim()).toEqual(["canceled"]);
  });

  it("skips its fetches, and says so only when the user asked for one", async () => {
    const updates: Array<SyncStatusUpdate> = [];
    const stop = subscribeToSyncStatus((update) => updates.push(update));
    expect(skipsPausedSource("account", "instagram")).toBe(false);

    await pauseSource("instagram");
    expect(skipsPausedSource("account", "instagram", "cron")).toBe(true);
    expect(updates).toEqual([]);

    expect(skipsPausedSource("account", "instagram", "manual")).toBe(true);
    expect(updates).toEqual([
      {
        accountId: "account",
        source: "instagram",
        state: "paused",
        message: "Instagram is paused. Resume it in Downloads.",
      },
    ]);
    stop();
  });
});
