import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { refreshSave } from "../refresh";
import {
  completeQueueGenerationIfSettled,
  createQueueGeneration,
  listQueueGenerations,
  releaseQueueGeneration,
  setQueueGenerationPaused,
  sweepSettledQueueGenerations,
} from "./queue-generations";
import {
  pauseAndDrainReconciler,
  pauseReconciler,
  startReconciler,
} from "./reconciler";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedSave(id: string): Promise<void> {
  (await getDb()).$raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'web', ?, ?, 'complete')`,
    )
    .run(id, id, `https://example.com/${id}`);
}

async function refresh(id: string): Promise<string> {
  const before = new Set((await listQueueGenerations()).map((row) => row.id));
  expect(await refreshSave(id)).toMatchObject({ ok: true });
  const created = (await listQueueGenerations()).find(
    (row) => !before.has(row.id),
  );
  if (!created) throw new Error("refresh created no generation");
  return created.id;
}

async function statusOf(id: string): Promise<string | undefined> {
  return (await listQueueGenerations()).find((row) => row.id === id)?.status;
}

describe.skipIf(!nativeSqliteAvailable())("settled queue generations", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-queue-generations-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Generations.pond"));
  });

  afterEach(() => {
    closeDb();
    vi.restoreAllMocks();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("completes a refresh whose tasks moved to a newer refresh", async () => {
    await seedSave("save");
    const first = await refresh("save");
    const second = await refresh("save");

    await sweepSettledQueueGenerations();

    expect(await statusOf(first)).toBe("done");
    expect(await statusOf(second)).toBe("active");
  });

  it("completes a refresh whose Save was deleted", async () => {
    await seedSave("save");
    const generation = await refresh("save");
    (await getDb()).$raw.prepare("DELETE FROM saves").run();

    await sweepSettledQueueGenerations();

    expect(await statusOf(generation)).toBe("done");
  });

  it("completes an empty generation only after its creator releases it", async () => {
    const generation = await createQueueGeneration({ kind: "sync" });

    await sweepSettledQueueGenerations();
    await completeQueueGenerationIfSettled(generation);
    expect(await statusOf(generation)).toBe("active");

    releaseQueueGeneration(generation);
    await sweepSettledQueueGenerations();
    expect(await statusOf(generation)).toBe("done");
  });

  it("leaves a paused generation paused", async () => {
    const generation = await createQueueGeneration({ kind: "sync" });
    releaseQueueGeneration(generation);
    await setQueueGenerationPaused(generation, true);

    await sweepSettledQueueGenerations();

    expect(await statusOf(generation)).toBe("paused");
  });

  it("completes generations left behind by an earlier run when the pipeline starts", async () => {
    (await getDb()).$raw
      .prepare(
        "INSERT INTO queue_generations (id, kind, status) VALUES ('stale', 'refresh', 'active')",
      )
      .run();

    pauseReconciler();
    startReconciler();
    await pauseAndDrainReconciler();

    expect(await statusOf("stale")).toBe("done");
  });
});
