import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import { syncConfigFor } from "@pond/schema/sources";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { inspectSourceAdmission } from "./source-admission";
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

const HOUR_MS = 60 * 60_000;

async function seedHarvests(
  source: Source,
  count: number,
  nextRunAt: number,
): Promise<void> {
  const { $raw } = await getDb();
  const save = $raw.prepare(
    `INSERT INTO saves (id, source, source_id, url, status)
    VALUES (?, ?, ?, ?, 'ingesting')`,
  );
  const task = $raw.prepare(
    `INSERT INTO tasks (
      id, save_id, source, op, status, deferred_reason, max_attempts,
      next_run_at, created_at
    ) VALUES (?, ?, ?, 'harvest_metadata', 'deferred', 'source_budget', 5, ?, ?)`,
  );
  $raw.transaction(() => {
    for (let index = 0; index < count; index++) {
      const id = `${source}-${index}`;
      save.run(id, source, id, `https://example.com/${source}/${index}`);
      task.run(`task-${id}`, id, source, nextRunAt, nextRunAt);
    }
  })();
}

/** Spends the Source's whole daily budget an hour ago. */
async function spendBudget(source: Source, at: number): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO source_request_ledger (source, requested_at, permits)
      VALUES (?, ?, 1500)`,
    )
    .run(source, at - HOUR_MS);
}

/** Leaves the Source one request in its hourly budget. */
async function leaveOnePermit(source: Source, at: number): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO source_request_ledger (source, requested_at, permits)
      VALUES (?, ?, ?)`,
    )
    .run(source, at - 60_000, syncConfigFor(source).rate.maxPerHour - 1);
}

describe.skipIf(!nativeSqliteAvailable())("claims under source budgets", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-source-budget-claims-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Budget.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("starts a Source with budget left behind another's spent backlog", async () => {
    const at = Date.now();
    await spendBudget("arena", at);
    await seedHarvests("arena", 600, at - 2 * HOUR_MS);
    await seedHarvests("cosmos", 1, at - HOUR_MS);

    const claimed = await claimDueTasks({
      owner: "test",
      limit: 4,
      availableInteractive: 0,
      availableBackground: 4,
      availableByOp: { harvest_metadata: 4 },
    });

    expect(claimed.map((task) => task.saveId)).toEqual(["cosmos-0"]);
    const { $raw } = await getDb();
    const parked = z.object({ nextRunAt: z.number() }).parse(
      $raw
        .prepare(
          `SELECT MIN(next_run_at) AS nextRunAt FROM tasks
            WHERE source = 'arena' AND next_run_at > ?`,
        )
        .get(at),
    );
    expect(parked.nextRunAt).toBe(at - HOUR_MS + 24 * HOUR_MS);
  });

  it("lets a large web import use its hourly budget all day", async () => {
    const { $raw } = await getDb();
    const send = $raw.prepare(
      `INSERT INTO source_request_ledger (source, requested_at, permits)
      VALUES ('web', ?, ?)`,
    );
    const start = Date.now();
    let left = 5000;
    let hours = 0;
    for (; hours < 24 && left > 0; hours += 1) {
      const at = start + hours * (HOUR_MS + 1);
      const { permits } = inspectSourceAdmission($raw, "web", at);
      send.run(at, Math.min(left, permits));
      left -= Math.min(left, permits);
    }

    expect({ left, hours }).toEqual({ left: 0, hours: 21 });
  });

  it("gives a Source with one permit left one harvest slot", async () => {
    const at = Date.now();
    await leaveOnePermit("arena", at);
    await seedHarvests("arena", 5, at - 2 * HOUR_MS);
    await seedHarvests("cosmos", 3, at - HOUR_MS);

    const claimed = await claimDueTasks({
      owner: "test",
      limit: 4,
      availableInteractive: 0,
      availableBackground: 4,
      availableByOp: { harvest_metadata: 4 },
    });

    expect(claimed.map((task) => task.saveId).sort()).toEqual([
      "arena-0",
      "cosmos-0",
      "cosmos-1",
      "cosmos-2",
    ]);
    const { $raw } = await getDb();
    const waiting = z.object({ count: z.number() }).parse(
      $raw
        .prepare(
          `SELECT COUNT(*) AS count FROM tasks
            WHERE source = 'arena' AND status = 'deferred' AND next_run_at = ?`,
        )
        .get(at - 2 * HOUR_MS),
    );
    expect(waiting.count).toBe(4);
  });
});
