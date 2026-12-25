import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { RateLimitedError, TransientError } from "./extractors/errors";
import { POLL_INTERVAL_MS } from "./reconciler-config";
import { claimDueTasks, releaseWebHostWaiter } from "./task-queue";
import { handleFailure, markDone } from "./task-settlement";
import { MAX_INFLIGHT_PER_WEB_HOST } from "./web-host-slots";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedWebHarvest(
  id: string,
  url: string,
  createdAt: number,
  status = "pending",
): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'web', ?, ?, 'ingesting')`,
    )
    .run(id, id, url);
  $raw
    .prepare(
      `INSERT INTO tasks (
        id, save_id, source, op, status, max_attempts, next_run_at, created_at
      ) VALUES (?, ?, 'web', 'harvest_metadata', ?, 5, ?, ?)`,
    )
    .run(`task-${id}`, id, status, createdAt, createdAt);
}

function claim(limit: number) {
  return claimDueTasks({
    owner: "test",
    limit,
    availableInteractive: 0,
    availableBackground: limit,
    availableByOp: { harvest_metadata: limit },
  });
}

async function failFirst(count: number, cause: Error, online = true) {
  const claimed = await claim(count);
  expect(claimed).toHaveLength(count);
  for (const task of claimed) await handleFailure(task, cause, () => online);
}

describe.skipIf(!nativeSqliteAvailable())("web harvest per-host limit", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-web-host-claims-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Hosts.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("spreads a bulk refresh across sites instead of one storefront", async () => {
    const at = Date.now() - 60_000;
    for (let index = 0; index < 9; index++) {
      await seedWebHarvest(
        `shop-${index}`,
        `https://balolo.de/products/${index}`,
        at + index,
      );
    }
    await seedWebHarvest("other", "https://example.com/post", at + 100);

    const claimed = await claim(4);

    expect(claimed.map((task) => task.saveId)).toEqual([
      "shop-0",
      "shop-1",
      "other",
    ]);
    const { $raw } = await getDb();
    expect(
      $raw
        .prepare(
          `SELECT DISTINCT status, deferred_reason AS reason FROM tasks
          WHERE save_id LIKE 'shop-%' AND status != 'running'`,
        )
        .all(),
    ).toEqual([{ status: "deferred", reason: "worker_capacity" }]);
  });

  it("counts work already running for the host", async () => {
    const at = Date.now() - 60_000;
    for (let index = 0; index < MAX_INFLIGHT_PER_WEB_HOST; index++) {
      await seedWebHarvest(
        `running-${index}`,
        `https://www.balolo.de/products/${index}`,
        at,
        "running",
      );
    }
    await seedWebHarvest("waiting", "https://balolo.de/products/x", at + 1);

    const before = Date.now();
    expect(await claim(1)).toEqual([]);

    const { $raw } = await getDb();
    const row = z
      .object({ status: z.string(), nextRunAt: z.number() })
      .parse(
        $raw
          .prepare(
            "SELECT status, next_run_at AS nextRunAt FROM tasks WHERE id = 'task-waiting'",
          )
          .get(),
      );
    expect(row.status).toBe("deferred");
    expect(row.nextRunAt).toBeGreaterThanOrEqual(before + POLL_INTERVAL_MS);
  });

  it("claims the host again once its running work finishes", async () => {
    const at = Date.now() - 60_000;
    await seedWebHarvest("first", "https://balolo.de/a", at);
    await seedWebHarvest("second", "https://balolo.de/b", at + 1);
    await seedWebHarvest("third", "https://balolo.de/c", at + 2);

    expect((await claim(4)).map((task) => task.saveId)).toEqual([
      "first",
      "second",
    ]);

    const { $raw } = await getDb();
    $raw
      .prepare(
        `UPDATE tasks SET status = 'done' WHERE save_id IN ('first', 'second')`,
      )
      .run();
    $raw
      .prepare("UPDATE tasks SET next_run_at = ? WHERE id = 'task-third'")
      .run(at);

    expect((await claim(4)).map((task) => task.saveId)).toEqual(["third"]);
  });

  it("lets the next task for a host run as soon as one of its slots frees", async () => {
    const at = Date.now() - 60_000;
    await seedWebHarvest("first", "https://balolo.de/a", at);
    await seedWebHarvest("second", "https://balolo.de/b", at + 1);
    await seedWebHarvest("third", "https://balolo.de/c", at + 2);
    await seedWebHarvest("fourth", "https://balolo.de/d", at + 3);
    await seedWebHarvest("elsewhere-1", "https://example.com/a", at + 4);
    await seedWebHarvest("elsewhere-2", "https://example.com/b", at + 5);

    expect((await claim(8)).map((task) => task.saveId).toSorted()).toEqual([
      "elsewhere-1",
      "elsewhere-2",
      "first",
      "second",
    ]);

    const { $raw } = await getDb();
    $raw
      .prepare("UPDATE tasks SET status = 'done' WHERE save_id = 'first'")
      .run();
    expect(
      await releaseWebHostWaiter({ saveId: "first", op: "harvest_metadata" }),
    ).toBe(true);

    expect((await claim(8)).map((task) => task.saveId)).toEqual(["third"]);
    const fourth = z
      .object({ status: z.string(), reason: z.string().nullable() })
      .parse(
        $raw
          .prepare(
            "SELECT status, deferred_reason AS reason FROM tasks WHERE id = 'task-fourth'",
          )
          .get(),
      );
    expect(fourth).toEqual({ status: "deferred", reason: "worker_capacity" });
  });

  it("releases nothing for work with no per-host limit", async () => {
    const at = Date.now() - 60_000;
    await seedWebHarvest("first", "https://balolo.de/a", at);
    const { $raw } = await getDb();
    $raw
      .prepare("UPDATE saves SET source = 'twitter' WHERE id = 'first'")
      .run();
    expect(
      await releaseWebHostWaiter({ saveId: "first", op: "harvest_metadata" }),
    ).toBe(false);
  });
});

describe.skipIf(!nativeSqliteAvailable())("web sites that fail", () => {
  const MINUTE_MS = 60_000;
  let directory = "";
  let at = 0;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-web-site-failures-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Failures.pond"));
    at = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: at });
  });

  afterEach(() => {
    vi.useRealTimers();
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  /** Queues links to `failing` sites, then one link each to twenty others. */
  async function seedSites(failing: number): Promise<void> {
    for (let index = 0; index < failing; index += 1) {
      await seedWebHarvest(
        `failing-${index}`,
        `https://failing-${index}.example/`,
        at - MINUTE_MS + index,
      );
    }
    for (let index = 0; index < 20; index += 1) {
      await seedWebHarvest(
        `other-${index}`,
        `https://site-${index}.example/`,
        at - 1000 + index,
      );
    }
  }

  it("keeps loading other sites when one asks Pond to wait an hour", async () => {
    await seedSites(1);
    await failFirst(1, new RateLimitedError(3600));

    expect(await claim(50)).toHaveLength(20);
    vi.setSystemTime(at + 59 * MINUTE_MS);
    expect(await claim(50)).toEqual([]);
    vi.setSystemTime(at + 60 * MINUTE_MS);
    expect((await claim(50)).map((task) => task.saveId)).toEqual(["failing-0"]);
  });

  it("keeps loading other sites when three are gone", async () => {
    await seedSites(3);
    await failFirst(3, new TransientError("web fetch failed: ENOTFOUND"));

    expect(await claim(50)).toHaveLength(20);
  });

  it("saves the attempts of queued links while this computer is offline", async () => {
    await seedSites(3);
    const offline = new TransientError("web fetch failed: ENOTFOUND");
    await failFirst(3, offline, false);

    expect(await claim(50)).toEqual([]);

    /** Back online, a dead site as the first try must not hold the rest any longer. */
    vi.setSystemTime(at + 11 * MINUTE_MS);
    await failFirst(1, offline);
    expect((await claim(50)).length).toBeGreaterThanOrEqual(19);
  });

  it("asks a site that limits Pond at most twice each time its wait ends", async () => {
    for (let index = 0; index < 100; index += 1) {
      await seedWebHarvest(
        `shop-${index}`,
        `https://shop.example/products/${index}`,
        at - MINUTE_MS + index,
      );
    }
    await seedWebHarvest("lookalike", "https://shop.example.org/", at - 1);
    const { $raw } = await getDb();
    $raw.prepare("UPDATE saves SET raw_json = ? WHERE id = 'shop-99'").run(
      JSON.stringify({
        capture: { id: "99", source: "web", url: "", media: [] },
        extractorId: "web-page",
        extractedAt: new Date(at).toISOString(),
      }),
    );

    const asked: Array<string> = [];
    const loaded: Array<string> = [];
    for (let passed = 0; passed < 5 * MINUTE_MS; passed += POLL_INTERVAL_MS) {
      vi.setSystemTime(at + passed);
      for (const task of await claim(8)) {
        if (task.local || task.saveId === "lookalike") {
          loaded.push(task.saveId);
          await markDone(task);
          continue;
        }
        asked.push(task.saveId);
        await handleFailure(task, new RateLimitedError(60), () => true);
      }
    }

    expect(asked.length).toBeGreaterThan(5);
    expect(asked.length).toBeLessThanOrEqual(5 * MAX_INFLIGHT_PER_WEB_HOST);
    expect(loaded.toSorted()).toEqual(["lookalike", "shop-99"]);
  });
});
