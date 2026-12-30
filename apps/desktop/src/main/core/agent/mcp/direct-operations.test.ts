import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folders, saveFolders, saves } from "@pond/schema/db";
import type { JsonObject } from "@pond/schema/json";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sandboxAppPaths } from "../../../app-paths";
import { guestLibrary } from "../../../database/guest";
import { closeDb, getDb, openLibraryIndex } from "../../../db";
import { invalidatePaths, libraryPaths, resolvePaths } from "../../../paths";
import type { PondPaths } from "../../../paths";
import { executeBatch } from "../../executor";
import {
  holderFile,
  holdLibrary,
  LibraryTakenError,
  readHolder,
} from "../../library-holder";
import { invalidatePrefs, setPrefs } from "../../prefs";
import { recordRecentLibrary } from "../../recent-libraries";
import type { PondReply } from "./app-client";
import { directRuntime } from "./direct-operations";
import type { ServerLink } from "./direct-operations";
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

async function never(): Promise<never> {
  throw new Error("An edit was passed on to the app.");
}

async function run(
  runtime: ReturnType<typeof directRuntime>,
  operation: string,
  args: JsonObject,
) {
  const request = { operation, arguments: args };
  const preview = await runtime.preview(request);
  if ("error" in preview) return preview;
  const { token } = Preview.parse(preview.data);
  return runtime.run({ ...request, token, expectedCount: 1 });
}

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

  const deletedAt = () =>
    inClosed(
      (db) =>
        db
          .select({ id: saves.id, deletedAt: saves.deletedAt })
          .from(saves)
          .all()
          .find((row) => row.id === "closed-save")?.deletedAt,
    );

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

  it("says Pond keeps the Library, and still reads it, while Pond holds it", async () => {
    writeFileSync(
      holderFile(closed),
      JSON.stringify({ pid: process.pid, token: "the-app", host: "app" }),
    );
    try {
      /** Only a server is sent an edit: the app is asked through its own socket for the Library it has selected. */
      const runtime = directRuntime(closed.libraryId, {
        waitMs: 50,
        server: { preview: never, run: never },
      });
      const refusal = await run(runtime, "saves.bulkEdit", {
        ids: ["closed-save"],
        operation: { kind: "rating", rating: 1 },
      });
      expect(refusal).toMatchObject({ reason: "library_held" });
      expect(JSON.stringify(refusal)).toMatch(/Waiting won't help/);
      expect(
        await runtime.run({ operation: "tags.list", arguments: {} }),
      ).toMatchObject({ ok: true });
    } finally {
      rmSync(holderFile(closed), { force: true });
    }
  });

  const rate = {
    operation: "saves.bulkEdit",
    arguments: {
      ids: ["closed-save"],
      operation: { kind: "rating", rating: 1 },
    },
  };
  const held = async (
    server: ServerLink,
    call: (runtime: ReturnType<typeof directRuntime>) => Promise<PondReply>,
  ) => {
    writeFileSync(
      holderFile(closed),
      JSON.stringify({ pid: process.pid, token: "a-server", host: "server" }),
    );
    try {
      return await call(
        directRuntime(closed.libraryId, { waitMs: 50, server }),
      );
    } finally {
      rmSync(holderFile(closed), { force: true });
    }
  };

  describe("while a Pond server keeps the Library", () => {
    it("passes the edit to that server and returns its answer", async () => {
      const sent: Array<unknown> = [];
      const server: ServerLink = {
        preview: async (libraryId, request) => {
          sent.push({ libraryId, request });
          return { ok: true, data: { token: "from-server", libraryId } };
        },
        run: async (request) => {
          sent.push(request);
          return { ok: true, data: { changed: 1 } };
        },
      };
      expect(await held(server, (runtime) => runtime.preview(rate))).toEqual({
        ok: true,
        data: { token: "from-server", libraryId: closed.libraryId },
      });
      const run = { ...rate, token: "from-server", expectedCount: 1 };
      expect(await held(server, (runtime) => runtime.run(run))).toEqual({
        ok: true,
        data: { changed: 1 },
      });
      expect(sent).toEqual([
        { libraryId: closed.libraryId, request: rate },
        run,
      ]);
    });

    it("returns the server's refusal for an operation it doesn't offer", async () => {
      const refusal = {
        reason: "library_held",
        error:
          "A Pond server (process 7) has this Library open and doesn't offer the snooze edit.",
      };
      const server: ServerLink = {
        preview: async () => refusal,
        run: async () => refusal,
      };
      expect(await held(server, (runtime) => runtime.preview(rate))).toEqual(
        refusal,
      );
    });

    it("says the Library is held when no server answers", async () => {
      const server: ServerLink = {
        preview: async () => null,
        run: async () => null,
      };
      const reply = await held(server, (runtime) => runtime.preview(rate));
      expect(reply).toMatchObject({ reason: "library_held" });
      expect(JSON.stringify(reply)).toMatch(/can't be reached from here/);
    });
  });

  it("asks for a retry while another agent is editing", async () => {
    const other = await holdLibrary(holderFile(closed), "agent");
    try {
      const runtime = directRuntime(closed.libraryId, { waitMs: 50 });
      expect(
        await run(runtime, "saves.bulkEdit", {
          ids: ["closed-save"],
          operation: { kind: "rating", rating: 1 },
        }),
      ).toMatchObject({ reason: "library_busy" });
    } finally {
      if (other.held) other.release();
    }
  });

  it("moves a Save to the Trash there and restores it", async () => {
    const runtime = directRuntime(closed.libraryId);
    expect(
      await run(runtime, "saves.bulkEdit", {
        ids: ["closed-save"],
        operation: { kind: "trash" },
      }),
    ).toMatchObject({ ok: true });
    expect(await deletedAt()).toBeInstanceOf(Date);
    /** The Save's own file carries the deletion, which is what another computer reads. */
    const info = () =>
      z
        .object({ deletedAt: z.unknown().optional() })
        .parse(
          JSON.parse(
            readFileSync(
              join(closed.savesDir, "closed-save.info", "info.json"),
              "utf8",
            ),
          ),
        ).deletedAt ?? null;
    expect(info()).not.toBeNull();

    expect(
      await run(runtime, "saves.bulkEdit", {
        ids: ["closed-save"],
        operation: { kind: "untrash" },
      }),
    ).toMatchObject({ ok: true });
    expect(await deletedAt()).toBeNull();
    expect(info()).toBeNull();
  });

  it("files a Save in a new folder there, in the index and in the Library's own files", async () => {
    const runtime = directRuntime(closed.libraryId);
    expect(
      await run(runtime, "folders.createWithSaves", {
        name: "From Agent",
        saveIds: ["closed-save"],
      }),
    ).toMatchObject({ ok: true });
    const filed = await inClosed((db) =>
      db
        .select({ name: folders.name, saveId: saveFolders.saveId })
        .from(saveFolders)
        .innerJoin(folders, eq(folders.id, saveFolders.folderId))
        .all(),
    );
    expect(filed).toEqual([{ name: "From Agent", saveId: "closed-save" }]);
    /** Other computers learn of the folder from the Library folder, not from this computer's index. */
    const synced = readdirSync(closed.libraryRoot, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".json") && !name.includes("items"))
      .map((name) => readFileSync(join(closed.libraryRoot, name), "utf8"))
      .join("\n");
    expect(synced).toContain("From Agent");

    const open = await getDb();
    expect(open.select().from(folders).all()).toEqual([]);
  });

  it("changes nothing once Pond has taken the Library mid-edit", async () => {
    const before = readFileSync(
      join(closed.savesDir, "closed-save.info", "info.json"),
      "utf8",
    );
    const { db } = await openLibraryIndex(closed, { recover: true });
    try {
      await expect(
        guestLibrary.run(
          {
            paths: closed,
            db,
            library: { id: closed.libraryId, name: "Closed" },
            lost: () => true,
          },
          () =>
            executeBatch([
              {
                kind: "update",
                model: "save",
                id: "closed-save",
                before: { rating: null },
                patch: { rating: 5 },
              },
            ]),
        ),
      ).rejects.toBeInstanceOf(LibraryTakenError);
    } finally {
      db.$raw.close();
    }
    expect(
      readFileSync(
        join(closed.savesDir, "closed-save.info", "info.json"),
        "utf8",
      ),
    ).toBe(before);
    expect(
      await inClosed(
        (db) =>
          db
            .select({ id: saves.id, rating: saves.rating })
            .from(saves)
            .all()
            .find((row) => row.id === "closed-save")?.rating,
      ),
    ).toBeNull();
    /** The undone write leaves no journal for a later open to replay. */
    expect(readdirSync(join(closed.libraryRoot, ".transactions"))).toEqual([]);
  });

  it("keeps taking edits after Pond undid one for it", async () => {
    const { db } = await openLibraryIndex(closed, { recover: true });
    let taken = false;
    try {
      await expect(
        guestLibrary.run(
          {
            paths: closed,
            db,
            library: { id: closed.libraryId, name: "Closed" },
            /** Pond takes the Library and undoes the write, journal and all, before the first file is written. */
            lost: () => {
              if (!taken) {
                taken = true;
                rmSync(join(closed.libraryRoot, ".transactions"), {
                  recursive: true,
                });
              }
              return true;
            },
          },
          () =>
            executeBatch([
              {
                kind: "update",
                model: "save",
                id: "closed-save",
                before: { rating: null },
                patch: { rating: 4 },
              },
            ]),
        ),
      ).rejects.toThrow();
    } finally {
      db.$raw.close();
    }
    expect(taken).toBe(true);
    expect(await edit("after-takeover")).toMatchObject({ ok: true });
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
    const refusal = await edit("stale");
    expect(refusal).toMatchObject({
      reason: "library_index_stale",
      error: expect.stringContaining(
        "changed since Pond last opened it on this computer",
      ),
    });
    /** Pond can't tell another computer from another process on this one. */
    expect(JSON.stringify(refusal)).not.toContain("another computer");
  });
  it("makes no folders for a Library that isn't on this computer", async () => {
    const away = `${closed.libraryRoot}.away`;
    renameSync(closed.libraryRoot, away);
    rmSync(closed.thumbnailCache, { recursive: true });
    try {
      expect(
        await directRuntime(closed.libraryId).run({
          operation: "tags.list",
          arguments: {},
        }),
      ).toMatchObject({ reason: "library_unavailable" });
      expect(existsSync(closed.thumbnailCache)).toBe(false);
    } finally {
      renameSync(away, closed.libraryRoot);
    }
  });
});
