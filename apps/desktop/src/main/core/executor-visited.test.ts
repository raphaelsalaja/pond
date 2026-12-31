import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncAction } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { guestLibrary } from "../database/guest";
import { closeDb, openLibraryIndex } from "../db";
import { broadcast } from "../lib/broadcast";
import { invalidatePaths, libraryPaths, resolvePaths } from "../paths";
import type { PondPaths } from "../paths";
import { executeBatch, registerSyncActionListener } from "./executor";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function create(id: string): Transaction {
  return {
    kind: "create",
    model: "save",
    id,
    data: {
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "complete",
    },
  };
}

describe.skipIf(!nativeAvailable())("changes in a visited Library", () => {
  let root = "";
  let visited: PondPaths;
  const heard = vi.fn<(action: SyncAction) => void>();
  let stop: (() => void) | undefined;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-visited-"));
    vi.stubEnv("POND_SANDBOX", root);
    const appData = sandboxAppPaths(root).userData;

    invalidatePaths();
    const first = resolvePaths(join(root, "Visited.pond"), appData);
    await executeBatch([create("first-save")]);
    closeDb();
    visited = libraryPaths(appData, first.libraryRoot, first.libraryId);

    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
    await executeBatch([create("open-save")]);
    stop = registerSyncActionListener(heard);
  });
  afterAll(() => {
    stop?.();
    closeDb();
    invalidatePaths();
    vi.unstubAllEnvs();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("reach the visitor and not the open Library's listeners", async () => {
    const seen = vi.fn<(action: SyncAction) => void>();
    const { db } = await openLibraryIndex(visited, { recover: true });
    try {
      await guestLibrary.run(
        {
          paths: visited,
          db,
          library: { id: visited.libraryId, name: "Visited" },
          onSyncAction: seen,
        },
        () => executeBatch([create("visited-save")]),
      );
    } finally {
      db.$raw.close();
    }
    expect(seen).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "visited-save", action: "I" }),
    );
    expect(heard).not.toHaveBeenCalled();
  });

  it("are not sent to the open Library's window", async () => {
    const sent: Array<string> = [];
    const windows = [
      {
        isDestroyed: () => false,
        webContents: {
          id: 1,
          getURL: () => "pond://app/index.html",
          send: (channel: string) => void sent.push(channel),
        },
      },
    ];
    const { db } = await openLibraryIndex(visited, { recover: true });
    try {
      guestLibrary.run(
        {
          paths: visited,
          db,
          library: { id: visited.libraryId, name: "Visited" },
        },
        () => broadcast("from-visited", null, windows),
      );
    } finally {
      db.$raw.close();
    }
    broadcast("from-open", null, windows);
    expect(sent).toEqual(["from-open"]);
  });

  it("in the open Library still reach its listeners", async () => {
    await executeBatch([create("second-open-save")]);
    expect(heard).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "second-open-save" }),
    );
  });
});
