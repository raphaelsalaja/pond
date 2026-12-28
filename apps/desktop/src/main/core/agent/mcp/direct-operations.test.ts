import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sandboxAppPaths } from "../../../app-paths";
import { guestLibrary } from "../../../database/guest";
import { closeDb, getDb, openLibraryIndex } from "../../../db";
import { invalidatePaths, libraryPaths, resolvePaths } from "../../../paths";
import type { PondPaths } from "../../../paths";
import { executeBatch } from "../../executor";
import { holderFile, holdLibrary, readHolder } from "../../library-holder";
import { invalidatePrefs, setPrefs } from "../../prefs";
import { recordRecentLibrary } from "../../recent-libraries";
import { directRuntime } from "./direct-operations";
import { listLibraries } from "./libraries";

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

async function allow(edit: boolean) {
  await setPrefs({
    agent: {
      mcpAccess: {
        defaults: { search: true, export: false, remember: false, edit },
      },
    },
  });
  invalidatePrefs();
}
const Preview = z.object({ token: z.string(), libraryId: z.string() });

describe.skipIf(!nativeAvailable())("editing a closed Library", () => {
  let root = "";
  let closed: PondPaths;

  async function inClosed<T>(
    run: (db: Awaited<ReturnType<typeof getDb>>) => T,
  ) {
    const { db } = await openLibraryIndex(closed, { recover: true });
    try {
      return await guestLibrary.run(
        {
          paths: closed,
          db,
          library: { id: closed.libraryId, name: "Closed" },
        },
        () => run(db),
      );
    } finally {
      db.$raw.close();
    }
  }

  const tagsOf = (id: string) =>
    inClosed(
      (db) =>
        db
          .select({ id: saves.id, tags: saves.tags })
          .from(saves)
          .all()
          .find((row) => row.id === id)?.tags,
    );

  async function edit(tag: string) {
    const runtime = directRuntime(closed.libraryId);
    const request = {
      operation: "saves.bulkEdit",
      arguments: {
        ids: ["closed-save"],
        operation: { kind: "tags", tags: [tag], mode: "add" },
      },
    };
    const preview = await runtime.preview(request);
    if ("error" in preview) return preview;
    const { token, libraryId } = Preview.parse(preview.data);
    expect(libraryId).toBe(closed.libraryId);
    return runtime.run({ ...request, token, expectedCount: 1 });
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-direct-"));
    vi.stubEnv("POND_SANDBOX", root);
    const appData = sandboxAppPaths(root).userData;

    /** Opened once in Pond, as a Library must be before an agent can reach it. */
    invalidatePaths();
    const first = resolvePaths(join(root, "Closed.pond"), appData);
    await executeBatch([create("closed-save")]);
    closeDb();
    closed = libraryPaths(appData, first.libraryRoot, first.libraryId);

    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
    await executeBatch([create("open-save")]);
    recordRecentLibrary(
      join(appData, "recent-libraries.json"),
      closed.libraryRoot,
    );
    await allow(true);
  });
  afterAll(() => {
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

  it("lists the operations that organize Saves, and none that need the app", async () => {
    const reply = await directRuntime(closed.libraryId).list();
    if ("error" in reply) throw new Error(reply.error);
    const names = z
      .array(z.object({ name: z.string() }))
      .parse(reply.data)
      .map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "saves.bulkEdit",
        "tags.rename",
        "folders.addSaves",
        "tags.list",
      ]),
    );
    expect(names).not.toContain("saves.addLinks");
  });

  it("tags a Save there, on disk and in the index, and leaves the open Library alone", async () => {
    expect(await edit("from-agent")).toMatchObject({ ok: true });

    expect(await tagsOf("closed-save")).toEqual(["from-agent"]);
    const onDisk = readFileSync(
      join(closed.savesDir, "closed-save.info", "info.json"),
      "utf8",
    );
    expect(onDisk).toContain("from-agent");

    const open = await getDb();
    expect(open.select({ id: saves.id }).from(saves).all()).toEqual([
      { id: "open-save" },
    ]);
    expect(readHolder(holderFile(closed))).toBeNull();
  });

  it("takes a second edit straight after the first", async () => {
    expect(await edit("again")).toMatchObject({ ok: true });
    expect(await tagsOf("closed-save")).toEqual(
      expect.arrayContaining(["from-agent", "again"]),
    );
  });

  it("reads through the same operations", async () => {
    const reply = await directRuntime(closed.libraryId).run({
      operation: "tags.list",
      arguments: {},
    });
    if ("error" in reply) throw new Error(reply.error);
    expect(JSON.stringify(reply.data)).toContain("from-agent");
  });

  it("says who is editing in list_libraries", async () => {
    const hold = await holdLibrary(holderFile(closed), "agent");
    try {
      const listed = await listLibraries();
      if ("error" in listed) throw new Error(listed.error);
      expect(
        listed.libraries.find((entry) => entry.id === closed.libraryId),
      ).toMatchObject({ heldBy: "agent", open: false });
    } finally {
      if (hold.held) hold.release();
    }
  });

  it("refuses while Pond holds the Library", async () => {
    writeFileSync(
      holderFile(closed),
      JSON.stringify({ pid: process.pid, token: "the-app", host: "app" }),
    );
    try {
      const runtime = directRuntime(closed.libraryId, { waitMs: 50 });
      const reply = await runtime.run({
        operation: "tags.list",
        arguments: {},
      });
      expect(reply).toMatchObject({ reason: "library_busy" });
    } finally {
      rmSync(holderFile(closed), { force: true });
    }
  });

  it("refuses an edit when Edit Library is off", async () => {
    await allow(false);
    try {
      expect(await directRuntime(closed.libraryId).denied("edit")).toMatch(
        /Edit Library is off/,
      );
      expect(await edit("not-allowed")).toMatchObject({ reason: "forbidden" });
      expect(await tagsOf("closed-save")).not.toContain("not-allowed");
    } finally {
      await allow(true);
    }
  });

  it("refuses when the Library folder changed after the index", async () => {
    const later = new Date(Date.now() + 60_000);
    const { utimesSync } = await import("node:fs");
    utimesSync(closed.savesDir, later, later);
    expect(await edit("stale")).toMatchObject({
      reason: "library_index_stale",
    });
  });
});
