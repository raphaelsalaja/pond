import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { saves, tasks } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guestLibrary } from "../../database/guest";
import { closeDb, getDb, openLibraryIndex } from "../../db";
import type { Db } from "../../db";
import { invalidatePaths, libraryPaths, resolvePaths } from "../../paths";
import { invalidatePrefs } from "../prefs";
import {
  kickReconciler,
  pauseAndDrainReconciler,
  reinitializeReconciler,
  resumeReconciler,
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

/** A Save whose last step is waiting for the queue. */
function seedWaiting(db: Db, id: string): void {
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "ingesting",
    })
    .run();
  db.insert(tasks)
    .values({
      id: `${id}:finalize`,
      saveId: id,
      source: "local",
      op: "finalize",
      status: "pending",
    })
    .run();
}

function taskStatus(db: Db, id: string): string | undefined {
  return db
    .select({ id: tasks.id, status: tasks.status })
    .from(tasks)
    .all()
    .find((task) => task.id === `${id}:finalize`)?.status;
}

describe.skipIf(!nativeSqliteAvailable())("the queue's Library", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-queue-library-"));
    app.setPath("userData", directory);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(directory, "Open.pond"), directory);
  });

  afterEach(async () => {
    await pauseAndDrainReconciler();
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  it("works on its own Library when another Library's request kicks it", async () => {
    await getDb();
    startReconciler();
    await reinitializeReconciler();
    await pauseAndDrainReconciler();

    const second = join(directory, "Second.pond");
    mkdirSync(join(second, "items"), { recursive: true });
    writeFileSync(
      join(second, "metadata.json"),
      JSON.stringify({ id: "second-library", name: "Second" }),
    );
    const paths = libraryPaths(directory, second, "second-library");
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      seedWaiting(db, "elsewhere");
      resumeReconciler();
      await nextTurn();
      await pauseAndDrainReconciler();

      await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Second" } },
        async () => {
          resumeReconciler();
          kickReconciler();
          await nextTurn();
          await pauseAndDrainReconciler();
        },
      );

      expect(taskStatus(db, "elsewhere")).toBe("pending");
    } finally {
      db.$raw.close();
    }
  });
});
