import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { executeBatch } from "../core/executor";
import { holderFile, readHolder } from "../core/library-holder";
import { invalidatePaths, libraryPaths, resolvePaths } from "../paths";
import { guestLibrary } from "./guest";
import { closeDb, getDb, openLibraryIndex, setLibraryHost } from "./lifecycle";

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

describe.skipIf(!nativeAvailable())("opening a Library", () => {
  let root = "";
  let appData = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-lifecycle-"));
    vi.stubEnv("POND_SANDBOX", root);
    appData = sandboxAppPaths(root).userData;
    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
  });
  afterEach(() => {
    closeDb();
    setLibraryHost("agent");
    invalidatePaths();
    vi.unstubAllEnvs();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  /** A second Library's folder and paths, the way the switcher resolves one that isn't open. */
  function secondLibrary() {
    const second = join(root, "Second.pond");
    mkdirSync(join(second, "items"), { recursive: true });
    writeFileSync(
      join(second, "metadata.json"),
      JSON.stringify({ id: "second-library", name: "Second" }),
    );
    return libraryPaths(appData, second, "second-library");
  }

  it("opens a second Library beside the open one and keeps their Saves apart", async () => {
    const open = await getDb();
    await executeBatch([create("in-open")]);

    const paths = secondLibrary();
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Second" } },
        () => executeBatch([create("in-second")]),
      );
      const ids = (from: typeof open) =>
        from
          .select({ id: saves.id })
          .from(saves)
          .all()
          .map((row) => row.id);
      expect(ids(db)).toEqual(["in-second"]);
      expect(ids(open)).toEqual(["in-open"]);
      expect(existsSync(join(paths.savesDir, "in-second.info"))).toBe(true);
      expect(existsSync(join(resolvePaths().savesDir, "in-second.info"))).toBe(
        false,
      );
      /** Opening the second Library left the open one in place. */
      expect(await getDb()).toBe(open);
    } finally {
      db.$raw.close();
    }
  });

  it("holds the Library while the app has it open and lets go on close", async () => {
    setLibraryHost("app");
    await getDb();
    const file = holderFile(resolvePaths());
    expect(readHolder(file)).toMatchObject({ pid: process.pid, host: "app" });
    closeDb();
    expect(readHolder(file)).toBeNull();
  });

  it("holds nothing after an agent's MCP server opens the Library", async () => {
    await getDb();
    expect(readHolder(holderFile(resolvePaths()))).toBeNull();
  });

  it("leaves a write in progress alone when another process holds the Library", async () => {
    const paths = resolvePaths();
    /** What a holder's unfinished write looks like on disk. */
    const journal = join(paths.libraryRoot, ".transactions", "in-flight");
    mkdirSync(journal, { recursive: true });
    writeFileSync(
      holderFile(paths),
      JSON.stringify({ pid: process.pid, token: "the-app", host: "app" }),
    );

    await getDb();
    expect(existsSync(journal)).toBe(true);

    closeDb();
    rmSync(holderFile(paths));
    await getDb();
    expect(existsSync(journal)).toBe(false);
  });
});
