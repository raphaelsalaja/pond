import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves, tasks } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { savesReadQueries } from "./saves-read";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("saves.listPage", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-list-page-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("can leave out Saves in Trash and those still downloading or failed", async () => {
    const db = await getDb();
    const states = [
      { status: "complete", deletedAt: null },
      { status: "ingesting", deletedAt: null },
      { status: "failed", deletedAt: null },
      { status: "complete", deletedAt: new Date(1) },
      { status: "complete", deletedAt: null },
      { status: "complete", deletedAt: null },
    ] as const;
    db.insert(saves)
      .values(
        states.map((state, index) => ({
          ...state,
          id: `save-${index}`,
          source: "local" as const,
          sourceId: `${index}`,
          url: `pond:local/${index}`,
          savedAt: new Date(index + 1),
        })),
      )
      .run();

    const all = await savesReadQueries["saves.listPage"]({ limit: 10 });
    expect(all.total).toBe(6);
    const first = await savesReadQueries["saves.listPage"]({
      limit: 2,
      completeOnly: true,
    });
    expect(first.total).toBe(3);
    expect(first.rows.map((row) => row.id)).toEqual(["save-5", "save-4"]);
    const second = await savesReadQueries["saves.listPage"]({
      limit: 2,
      completeOnly: true,
      cursor: first.nextCursor,
    });
    expect(second.rows.map((row) => row.id)).toEqual(["save-0"]);
    expect(second.nextCursor).toBeNull();
  });

  it("can leave out tasks and change nothing else", async () => {
    const db = await getDb();
    const ids = ["save-0", "save-1", "save-2"];
    db.insert(saves)
      .values(
        ids.map((id, index) => ({
          id,
          source: "local" as const,
          sourceId: id,
          url: `pond:local/${id}`,
          status: "complete" as const,
          savedAt: new Date(index + 1),
        })),
      )
      .run();
    db.insert(tasks)
      .values(
        ids.map((id) => ({
          id: `${id}-finalize`,
          saveId: id,
          source: "local" as const,
          op: "finalize" as const,
          status: "done" as const,
        })),
      )
      .run();

    const input = { limit: 2, completeOnly: true };
    const full = await savesReadQueries["saves.listPage"](input);
    const light = await savesReadQueries["saves.listPage"]({
      ...input,
      withoutTasks: true,
    });
    expect(full.rows.map((row) => row.tasks?.length)).toEqual([1, 1]);
    expect(light).toEqual({
      ...full,
      rows: full.rows.map(({ tasks: _tasks, ...row }) => row),
    });
    expect(light.rows.some((row) => "tasks" in row)).toBe(false);
  });
});
