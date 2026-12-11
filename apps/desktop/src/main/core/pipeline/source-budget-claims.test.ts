import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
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

describe.skipIf(!nativeSqliteAvailable())("claims under a spent budget", () => {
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
});
