import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApiSave } from "@pond/schema/api";
import { folders, saves } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  REMOTE_BROWSE_LIMIT,
  REMOTE_TAG_NAME_ERROR,
  REMOTE_PLACES,
  REMOTE_VIEW_UNOPENABLE_ERROR,
} from "../../shared/remote-library-contracts";
import type {
  RemoteBulkEdit,
  RemotePlace,
  RemoteEdit,
} from "../../shared/remote-library-contracts";
import { registerPondOperations } from "../core/agent/operations";
import { hasUserTitle } from "../core/user-metadata";
import { closeDb, getDb, getGlobalDb } from "../db";
import type { EnqueueDependencies } from "../http/enqueue";
import { createRemoteGuard } from "../http/remote-guard";
import { buildApiApp, listenApi } from "../http/server";
import type { RunningServer } from "../http/server";
import { invalidatePaths, resolvePaths } from "../paths";
import {
  registerServerOperations,
  SERVER_OPERATIONS,
} from "../server-operations";
import {
  createRemoteLibraryClient,
  normalizeServerAddress,
  RemoteLibraryError,
} from "./client";

const SERVER_TOKEN = "server-token-0123456789abcdef0123456789";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** Runs `make` the first time it is asked for, and answers the same result after. */
function once<Value>(make: () => Promise<Value>) {
  let made: Promise<Value> | null = null;
  return () => {
    made ??= make();
    return made;
  };
}

async function seed(id: string, title: string, savedAt: number) {
  (await getDb())
    .insert(saves)
    .values({
      id,
      source: "web",
      sourceId: id,
      url: `https://example.com/${id}`,
      title,
      notes: `A note on ${title}`,
      mediaType: "link",
      savedAt: new Date(savedAt),
    })
    .run();
}

/**
 * Folders, tags and Smart Folders list only Saves that finished saving, and a finished Save
 * needs its metadata file to be edited. A seeded Save has none, so it is marked finished only to be listed.
 */
/** Rules that match the Saves with one tag. */
const tagged = (name: string) => ({
  combinator: "and" as const,
  rules: [{ field: "tags" as const, operator: "some" as const, value: [name] }],
});

async function listable(id: string, finished: boolean) {
  (await getDb())
    .update(saves)
    .set({ status: finished ? "complete" : "ingesting" })
    .where(eq(saves.id, id))
    .run();
}

/** Stands in for the ingest pipeline, writing the Save row the way enqueue does. */
const enqueue: EnqueueDependencies = {
  getDb,
  async enqueue(url) {
    const id = "save-enqueued";
    (await getDb())
      .insert(saves)
      .values({
        id,
        source: "web",
        sourceId: id,
        url,
        status: "ingesting",
        savedAt: new Date(3000),
      })
      .run();
    return { id, created: true };
  },
  setSaveTags: async () => {},
  addSavesToFolder: async () => {},
};

function serverApp() {
  return buildApiApp({
    version: "9.9.9",
    guard: createRemoteGuard({ allowedHosts: [], allowedOrigins: [] }),
    token: async () => SERVER_TOKEN,
    scopedToken: async () => null,
    libraryLocations: false,
    mcpSnippet: false,
    enqueue,
  });
}

describe("normalizeServerAddress", () => {
  it("adds http and the server port to a bare host", () => {
    expect(normalizeServerAddress("100.64.0.2")).toBe(
      "http://100.64.0.2:41620",
    );
    expect(normalizeServerAddress(" pond.local:9000 ")).toBe(
      "http://pond.local:9000",
    );
  });

  it("keeps the port a scheme implies, so a proxy on 443 works", () => {
    expect(normalizeServerAddress("https://pond.example.com/")).toBe(
      "https://pond.example.com",
    );
    expect(normalizeServerAddress("https://example.com/pond/api/v2/")).toBe(
      "https://example.com/pond",
    );
  });

  it("refuses other schemes and credentials in the address", () => {
    expect(() => normalizeServerAddress("ftp://pond.example.com")).toThrow(
      RemoteLibraryError,
    );
    expect(() =>
      normalizeServerAddress("https://user:secret@pond.example.com"),
    ).toThrow("Token field");
  });
});

describe.skipIf(!nativeSqliteAvailable())("remote Library client", () => {
  let directory = "";
  let server: RunningServer;
  let address = "";

  /** One Library for the suite: prefs open Pond's global database, which stays cached until it is closed here. */
  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-remote-client-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Studio.pond"));
    await seed("save-1", "Harbour lights", 1000);
    await seed("save-2", "Granite steps", 2000);
    registerServerOperations();
    server = await listenApi(serverApp(), "127.0.0.1", 0);
    address = normalizeServerAddress(`127.0.0.1:${server.port}`);
  });

  /** Windows can't remove a folder while SQLite still holds a file in it, so both databases close first. */
  afterAll(async () => {
    await server.close();
    closeDb();
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  it("reads the served Library's name and size", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    expect(await client.info()).toEqual({
      address,
      libraryName: "My Pond",
      libraryId: expect.any(String),
      version: "9.9.9",
      saveCount: 2,
    });
  });

  it("lists, searches and reads Saves", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const page = await client.list(0);
    expect(page.hasMore).toBe(false);
    expect(page.saves.map((save) => save.id)).toEqual(["save-2", "save-1"]);
    expect(page.saves[1]).toMatchObject({
      title: "Harbour lights",
      url: "https://example.com/save-1",
    });

    const found = await client.search("harbour");
    expect(found.saves.map((save) => save.id)).toEqual(["save-1"]);

    expect(await client.text("save-1")).toMatchObject({
      id: "save-1",
      note: "A note on Harbour lights",
    });
    expect(await client.thumbnail("save-1", "small")).toBeNull();
  });

  it("returns a page as long as it is asked for", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const page = await client.list(0, 1);
    expect(page.saves.map((save) => save.id)).toEqual(["save-2"]);
    expect(page.hasMore).toBe(true);
    expect((await client.list(1, 1)).saves.map((save) => save.id)).toEqual([
      "save-1",
    ]);
  });

  it("says plainly when the token is wrong", async () => {
    const client = createRemoteLibraryClient({ address, token: "wrong" });
    const failure = await client.info().catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(RemoteLibraryError);
    expect(failure).toMatchObject({ kind: "token", code: "unauthorized" });
    expect(String(failure)).toContain("server-token file");
  });

  it("says plainly when nothing answers", async () => {
    const stopped = await listenApi(serverApp(), "127.0.0.1", 0);
    await stopped.close();
    const client = createRemoteLibraryClient({
      address: normalizeServerAddress(`127.0.0.1:${stopped.port}`),
      token: SERVER_TOKEN,
    });
    await expect(client.list(0)).rejects.toMatchObject({
      kind: "unreachable",
      message: expect.stringContaining(`127.0.0.1:${stopped.port}`),
    });
  });

  it("adds and removes a Save's tags through the server", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();

    await client.editTags({
      libraryId,
      id: "save-1",
      add: ["coast", "night"],
      remove: [],
    });
    expect((await client.save("save-1")).tags).toEqual(["coast", "night"]);

    await client.editTags({
      libraryId,
      id: "save-1",
      add: [],
      remove: ["coast"],
    });
    expect((await client.save("save-1")).tags).toEqual(["night"]);
  });

  it("changes no tags without the server token", async () => {
    const { libraryId } = await createRemoteLibraryClient({
      address,
      token: SERVER_TOKEN,
    }).info();
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    await expect(
      stranger.editTags({
        libraryId,
        id: "save-2",
        add: ["intruder"],
        remove: [],
      }),
    ).rejects.toMatchObject({ kind: "token", code: "unauthorized" });

    const unauthenticated = await fetch(`${address}/api/v2/saves/tags`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: ["save-2"], add: ["intruder"] }),
    });
    expect(unauthenticated.status).toBe(401);

    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    expect((await client.save("save-2")).tags).toEqual([]);
  });

  it("refuses an edit meant for a Library the server no longer serves", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    await expect(
      client.editTags({
        libraryId: "another-library",
        id: "save-2",
        add: ["coast"],
        remove: [],
      }),
    ).rejects.toMatchObject({
      code: "library_mismatch",
      message: expect.stringContaining("different Library"),
    });
    expect((await client.save("save-2")).tags).toEqual([]);
  });

  it("refuses tags the server's schema doesn't accept", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    await expect(
      client.editTags({ libraryId, id: "save-2", add: ["  "], remove: [] }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      client.editTags({ libraryId, id: "missing", add: ["coast"], remove: [] }),
    ).rejects.toMatchObject({ code: "save_not_found" });
  });

  it("renames a Save through the server, which keeps the name over later fetches", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const before = await client.save("save-2");
    expect(hasUserTitle("save-2")).toBe(false);

    await client.edit(libraryId, {
      kind: "title",
      id: "save-2",
      title: "Quay at dusk",
    });
    expect((await client.save("save-2"))?.title).toBe("Quay at dusk");
    expect(hasUserTitle("save-2")).toBe(true);

    /** The server checks the name itself: a client that skips the window's schema is still refused. */
    for (const title of ["   ", "a".repeat(201)]) {
      await expect(
        client.edit(libraryId, { kind: "title", id: "save-2", title }),
      ).rejects.toMatchObject({ code: "invalid_request" });
    }
    await expect(
      client.edit(libraryId, { kind: "title", id: "missing", title: "Quay" }),
    ).rejects.toMatchObject({ code: "save_not_found" });
    await expect(
      client.edit("another-library", {
        kind: "title",
        id: "save-2",
        title: "Elsewhere",
      }),
    ).rejects.toMatchObject({ code: "library_mismatch" });
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    await expect(
      stranger.edit(libraryId, {
        kind: "title",
        id: "save-2",
        title: "Theirs",
      }),
    ).rejects.toMatchObject({ kind: "token" });
    expect((await client.save("save-2"))?.title).toBe("Quay at dusk");

    await client.edit(libraryId, {
      kind: "title",
      id: "save-2",
      title: before?.title ?? "Untitled",
    });
  });

  it("says to update the server when it has no route to rename a Save", async () => {
    const old = createRemoteLibraryClient({
      address,
      token: SERVER_TOKEN,
      fetch: async () => new Response("Not Found", { status: 404 }),
    });
    await expect(
      old.edit("library", { kind: "title", id: "save-2", title: "Quay" }),
    ).rejects.toThrow(
      "This server can't rename a Save. Update Pond on the server.",
    );
  });

  it("rates, favorites, annotates, files and trashes a Save through the server", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    (await getDb())
      .insert(folders)
      .values({ id: "folder-1", name: "Coast" })
      .run();
    expect(await client.folders()).toEqual([
      { id: "folder-1", name: "Coast", parentId: null, color: null, count: 0 },
    ]);

    await client.edit(libraryId, { kind: "rating", id: "save-2", rating: 4 });
    await client.edit(libraryId, {
      kind: "favorite",
      id: "save-2",
      favorite: true,
    });
    await client.edit(libraryId, {
      kind: "note",
      id: "save-2",
      note: "Use for the cover",
    });
    await client.edit(libraryId, {
      kind: "folders",
      id: "save-2",
      add: ["folder-1"],
      remove: [],
    });
    expect(await client.save("save-2")).toMatchObject({
      rating: 4,
      favorite: true,
      note: "Use for the cover",
      folderIds: ["folder-1"],
      deletedAt: null,
    });

    await client.edit(libraryId, {
      kind: "folders",
      id: "save-2",
      add: [],
      remove: ["folder-1"],
    });
    await client.edit(libraryId, { kind: "trash", id: "save-2" });
    const trashed = await client.save("save-2");
    expect(trashed.folderIds).toEqual([]);
    expect(trashed.deletedAt).toEqual(expect.any(Number));
    expect((await client.list(0)).saves.map((save) => save.id)).toEqual([
      "save-1",
    ]);

    await client.edit(libraryId, { kind: "restore", id: "save-2" });
    expect((await client.save("save-2")).deletedAt).toBeNull();
  });

  describe("editing several Saves at once", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const ids = ["save-1", "save-2"];
      const both = () => Promise.all(ids.map((id) => client.save(id)));
      const before = await both();

      const [first, second] = ids;
      if (!first || !second) throw new Error("Two Saves are needed");
      return { client, libraryId, ids, both, before, first, second };
    });

    it("refuses it for a wrong token or another Library", async () => {
      const { client, libraryId, ids, both, before } = await shared();
      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      const edits: ReadonlyArray<RemoteBulkEdit> = [
        { kind: "tags", ids, add: ["intruder"], remove: [] },
        { kind: "folders", ids, add: ["folder-1"], remove: [] },
        { kind: "rating", ids, rating: 5 },
        { kind: "favorite", ids, favorite: true },
        { kind: "trash", ids },
      ];
      for (const edit of edits) {
        await expect(stranger.editMany(libraryId, edit)).rejects.toMatchObject({
          kind: "token",
        });
        await expect(
          client.editMany("another-library", edit),
        ).rejects.toMatchObject({ code: "library_mismatch" });
      }
      expect(await both()).toEqual(before);
    });

    it("tags, rates and favorites every Save named", async () => {
      const { client, libraryId, ids, both } = await shared();
      expect(
        await client.editMany(libraryId, {
          kind: "tags",
          ids,
          add: ["pair"],
          remove: [],
        }),
      ).toEqual({ changed: 2, ids, missing: 0 });
      await client.editMany(libraryId, { kind: "rating", ids, rating: 3 });
      await client.editMany(libraryId, {
        kind: "favorite",
        ids,
        favorite: true,
      });
      for (const save of await both()) {
        expect(save.tags).toContain("pair");
        expect(save).toMatchObject({ rating: 3, favorite: true });
      }
    });

    it("moves them to Trash and brings them back", async () => {
      const { client, libraryId, ids, both } = await shared();
      /** Trash keeps the Saves, and one edit brings both back. */
      expect(await client.editMany(libraryId, { kind: "trash", ids })).toEqual({
        changed: 2,
        ids,
        missing: 0,
      });
      for (const save of await both()) {
        expect(save.deletedAt).toEqual(expect.any(Number));
      }
      expect(
        await client.editMany(libraryId, { kind: "restore", ids }),
      ).toEqual({
        changed: 2,
        ids,
        missing: 0,
      });
      for (const save of await both()) expect(save.deletedAt).toBeNull();
    });

    it("names only the Saves it moved to Trash", async () => {
      const { client, libraryId, ids, first, second } = await shared();
      /** A Save another client already moved to Trash isn't named as moved by this edit, so Undo here leaves it there. */
      await client.edit(libraryId, { kind: "trash", id: second });
      expect(await client.editMany(libraryId, { kind: "trash", ids })).toEqual({
        changed: 1,
        ids: [first],
        missing: 0,
      });
      expect(await client.editMany(libraryId, { kind: "trash", ids })).toEqual({
        changed: 0,
        ids: [],
        missing: 0,
      });
      expect(
        await client.editMany(libraryId, { kind: "restore", ids: [first] }),
      ).toEqual({ changed: 1, ids: [first], missing: 0 });
      expect((await client.save(second)).deletedAt).toEqual(expect.any(Number));
    });

    it("counts a Save deleted for good and restores the rest", async () => {
      const { client, libraryId, both, first, second } = await shared();
      /** A Save deleted for good is counted, and the rest still come back. */
      await client.editMany(libraryId, { kind: "trash", ids: [first] });
      expect(
        await client.editMany(libraryId, {
          kind: "restore",
          ids: [first, second, "save-purged"],
        }),
      ).toEqual({ changed: 2, ids: [first, second], missing: 1 });
      for (const save of await both()) expect(save.deletedAt).toBeNull();
      expect(
        await client.editMany(libraryId, {
          kind: "restore",
          ids: ["save-purged"],
        }),
      ).toEqual({ changed: 0, ids: [], missing: 1 });
    });

    it("removes a tag and a folder from every Save named", async () => {
      const { client, libraryId, ids, both } = await shared();
      /** Removing takes the tag, and then the folder, off every Save named and leaves their other tags. */
      const kept = (await both()).map((save) =>
        save.tags.filter((tag) => tag !== "pair"),
      );
      await client.editMany(libraryId, {
        kind: "tags",
        ids,
        add: [],
        remove: ["pair"],
      });
      expect((await both()).map((save) => save.tags)).toEqual(kept);
      const shelf = await client.createFolder(libraryId, "Shelf");
      await client.editMany(libraryId, {
        kind: "folders",
        ids,
        add: [shelf.id],
        remove: [],
      });
      for (const save of await both()) {
        expect(save.folderIds).toContain(shelf.id);
      }
      await client.editMany(libraryId, {
        kind: "folders",
        ids,
        add: [],
        remove: [shelf.id],
      });
      for (const save of await both()) {
        expect(save.folderIds).not.toContain(shelf.id);
      }
      await client.organize(libraryId, { kind: "folder.delete", id: shelf.id });
      await client.editMany(libraryId, { kind: "rating", ids, rating: 0 });
      await client.editMany(libraryId, {
        kind: "favorite",
        ids,
        favorite: false,
      });
    });
  });

  it("refuses every edit without the server token or for another Library", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const before = await client.save("save-1");
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    const edits: ReadonlyArray<RemoteEdit> = [
      { kind: "folders", id: "save-1", add: ["folder-1"], remove: [] },
      { kind: "trash", id: "save-1" },
      { kind: "restore", id: "save-1" },
      { kind: "rating", id: "save-1", rating: 5 },
      { kind: "favorite", id: "save-1", favorite: true },
      { kind: "note", id: "save-1", note: "intruder" },
    ];
    for (const edit of edits) {
      await expect(stranger.edit(libraryId, edit)).rejects.toMatchObject({
        kind: "token",
      });
      await expect(client.edit("another-library", edit)).rejects.toMatchObject({
        code: "library_mismatch",
      });
    }
    await expect(stranger.folders()).rejects.toMatchObject({ kind: "token" });
    expect(await client.save("save-1")).toEqual(before);
  });

  it("refuses edits the server's schemas and Library don't accept", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    await expect(
      client.edit(libraryId, { kind: "rating", id: "save-1", rating: 9 }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: ["no-such-folder"],
        remove: [],
      }),
    ).rejects.toMatchObject({ code: "folder_not_found" });
    await expect(
      client.edit(libraryId, { kind: "trash", id: "missing" }),
    ).rejects.toMatchObject({ code: "save_not_found" });
  });

  /** Last, since it adds a Save the other tests don't expect. */
  it("saves a link to the served Library", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    expect(await client.enqueue("https://example.com/new")).toEqual({
      id: "save-enqueued",
      created: true,
    });
    const page = await client.list(0);
    expect(page.saves[0]).toMatchObject({
      id: "save-enqueued",
      url: "https://example.com/new",
      status: "ingesting",
    });
  });
});

async function folderCount() {
  return (await getDb()).select().from(folders).all().length;
}

describe.skipIf(!nativeSqliteAvailable())("server operations", () => {
  let directory = "";
  let server: RunningServer;
  let address = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-remote-operations-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Studio.pond"));
    await seed("save-1", "Harbour lights", 1000);
    registerServerOperations();
    server = await listenApi(serverApp(), "127.0.0.1", 0);
    address = normalizeServerAddress(`127.0.0.1:${server.port}`);
  });

  afterAll(async () => {
    await server.close();
    closeDb();
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  function call(
    path: string,
    body?: { operation: string; arguments: Record<string, JsonValue> },
    token: string | null = SERVER_TOKEN,
  ) {
    return fetch(`${address}/api/v2/operations${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(body && { "content-type": "application/json" }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  const Envelope = z.object({
    data: z.array(z.object({ name: z.string() })).optional(),
    error: z.object({ code: z.string() }).optional(),
  });

  async function answer(response: Response) {
    return {
      status: response.status,
      ...Envelope.parse(await response.json()),
    };
  }

  /** Runs first: the server answers `rate_limited`, not `unauthorized`, once the tests below have sent it ten wrong tokens. */
  it("answers no operation without the server token", async () => {
    expect((await answer(await call("", undefined, null))).status).toBe(401);
    for (const path of ["/preview", "/run"]) {
      const response = await call(
        path,
        { operation: "folders.create", arguments: { name: "Slip" } },
        null,
      );
      expect((await answer(response)).error?.code).toBe("unauthorized");
    }
  });

  it("creates a folder and files a Save in it", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const folder = await client.createFolder(libraryId, "Quay");
    expect(folder).toMatchObject({ name: "Quay", parentId: null, count: 0 });
    expect((await client.folders()).map((entry) => entry.name)).toEqual([
      "Quay",
    ]);
    await client.edit(libraryId, {
      kind: "folders",
      id: "save-1",
      add: [folder.id],
      remove: [],
    });
    expect((await client.save("save-1")).folderIds).toEqual([folder.id]);
  });

  it("nests, renames and removes folders, keeping their Saves", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const named = async (name: string) => {
      const found = (await client.folders()).find(
        (folder) => folder.name === name,
      );
      if (!found) throw new Error(`No folder named ${name}`);
      return found;
    };
    const parent = await client.createFolder(libraryId, "Harbour");
    await client.organize(libraryId, {
      kind: "folder.create",
      name: "Boats",
      parentId: parent.id,
    });
    const child = await named("Boats");
    expect(child.parentId).toBe(parent.id);

    await client.organize(libraryId, {
      kind: "folder.rename",
      id: child.id,
      name: "Sailing Boats",
    });
    expect((await named("Sailing Boats")).id).toBe(child.id);

    await client.edit(libraryId, {
      kind: "folders",
      id: "save-1",
      add: [child.id],
      remove: [],
    });
    await client.organize(libraryId, {
      kind: "folder.delete",
      id: parent.id,
    });
    const names = (await client.folders()).map((folder) => folder.name);
    expect(names).not.toContain("Harbour");
    expect(names).not.toContain("Sailing Boats");
    const kept = await client.save("save-1");
    expect(kept.deletedAt).toBeNull();
    expect(kept.folderIds).not.toContain(child.id);
    expect((await client.list(0)).saves.map((save) => save.id)).toContain(
      "save-1",
    );
  });

  describe("moving a folder", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const made = [];
      for (const name of ["Move A", "Move B", "Move C"]) {
        made.push(await client.createFolder(libraryId, name));
      }
      const [a, b, c] = made;
      if (!a || !b || !c) throw new Error("Three folders are needed");
      const mine = new Set(made.map((folder) => folder.id));
      /** These three as the server lists them: their order, and what each is in. */
      const listed = async () =>
        (await client.folders()).flatMap((folder) =>
          mine.has(folder.id) ? [`${folder.name} in ${folder.parentId}`] : [],
        );
      const move = (id: string, parentId: string | null, beforeId?: string) =>
        client.organize(libraryId, {
          kind: "folder.move",
          id,
          parentId,
          beforeId,
        });

      return { client, libraryId, a, b, c, listed, move };
    });

    it("moves it among its siblings", async () => {
      const { a, c, listed, move } = await shared();
      await move(c.id, null, a.id);
      expect(await listed()).toEqual([
        "Move C in null",
        "Move A in null",
        "Move B in null",
      ]);
      await move(c.id, null);
      expect(await listed()).toEqual([
        "Move A in null",
        "Move B in null",
        "Move C in null",
      ]);
    });

    it("moves it into another folder and back out, with its Saves", async () => {
      const { client, libraryId, a, b, listed, move } = await shared();
      await move(b.id, a.id);
      expect(await listed()).toContain(`Move B in ${a.id}`);
      /** A Save filed in the moved folder stays filed in it. */
      await client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: [b.id],
        remove: [],
      });
      await move(b.id, null);
      expect(await listed()).toContain("Move B in null");
      expect((await client.save("save-1")).folderIds).toContain(b.id);
    });

    it("refuses a folder inside itself, a missing folder and a stale place", async () => {
      const { a, b, c, listed, move } = await shared();
      /** The server refuses a folder inside itself or its subfolder, a missing folder and a stale place. */
      await move(b.id, a.id);
      await expect(move(a.id, b.id)).rejects.toThrow(
        "A folder cannot contain itself.",
      );
      await expect(move(a.id, a.id)).rejects.toThrow(
        "A folder cannot contain itself.",
      );
      await expect(move("no-such-folder", null)).rejects.toThrow(
        "Folder no longer exists.",
      );
      await expect(move(c.id, "no-such-folder")).rejects.toThrow(
        "Destination folder no longer exists.",
      );
      await expect(move(c.id, null, b.id)).rejects.toThrow(
        "The destination changed. Try again.",
      );
      expect(await listed()).toContain(`Move B in ${a.id}`);
    });

    it("moves nothing for a wrong token or another Library", async () => {
      const { client, libraryId, a, b, c, listed } = await shared();
      /** A wrong token or another Library moves nothing. */
      const before = await listed();
      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      await expect(
        stranger.organize(libraryId, {
          kind: "folder.move",
          id: b.id,
          parentId: null,
        }),
      ).rejects.toMatchObject({ kind: "token" });
      await expect(
        client.organize("another-library", {
          kind: "folder.move",
          id: b.id,
          parentId: null,
        }),
      ).rejects.toMatchObject({ code: "library_mismatch" });
      expect(await listed()).toEqual(before);

      await client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: [],
        remove: [b.id],
      });
      for (const folder of [a, c]) {
        await client.organize(libraryId, {
          kind: "folder.delete",
          id: folder.id,
        });
      }
    });
  });

  describe("organizing tags", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const names = async () =>
        (await client.tags()).map((tag) => tag.name).sort();
      return { client, libraryId, names };
    });

    it("renames and merges tags", async () => {
      const { client, libraryId, names } = await shared();
      await client.editTags({
        libraryId,
        id: "save-1",
        add: ["seaside", "shoreline", "dock"],
        remove: [],
      });
      expect(await names()).toEqual(["dock", "seaside", "shoreline"]);

      await client.organize(libraryId, {
        kind: "tag.rename",
        from: "seaside",
        to: "coast",
      });
      await client.organize(libraryId, {
        kind: "tag.merge",
        from: ["shoreline"],
        to: "coast",
      });
      expect(await names()).toEqual(["coast", "dock"]);
      expect((await client.save("save-1")).tags.sort()).toEqual([
        "coast",
        "dock",
      ]);
    });

    it("makes, fills, renames, empties and removes a tag group", async () => {
      const { client, libraryId, names } = await shared();
      await client.organize(libraryId, {
        kind: "group.create",
        name: "Places",
      });
      await client.organize(libraryId, {
        kind: "group.add",
        tag: "coast",
        group: "Places",
      });
      expect(await client.tagGroups(libraryId)).toEqual([
        { name: "Places", tagNames: ["coast"] },
      ]);
      await client.organize(libraryId, {
        kind: "group.rename",
        from: "Places",
        to: "Coasts",
      });
      await client.organize(libraryId, {
        kind: "group.remove",
        tag: "coast",
        group: "Coasts",
      });
      expect(await client.tagGroups(libraryId)).toEqual([
        { name: "Coasts", tagNames: [] },
      ]);
      await client.organize(libraryId, {
        kind: "group.delete",
        name: "Coasts",
      });
      expect(await client.tagGroups(libraryId)).toEqual([]);
      expect(await names()).toEqual(["coast", "dock"]);
    });

    it("removes a tag and keeps its Save, and nothing for a wrong token or another Library", async () => {
      const { client, libraryId, names } = await shared();
      /** Removing a tag takes it off the Save and keeps the Save. */
      await client.organize(libraryId, { kind: "tag.delete", name: "dock" });
      expect(await names()).toEqual(["coast"]);
      expect((await client.save("save-1")).tags).toEqual(["coast"]);

      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      await expect(
        stranger.organize(libraryId, { kind: "tag.delete", name: "coast" }),
      ).rejects.toMatchObject({ kind: "token" });
      await expect(
        client.organize("another-library", {
          kind: "tag.delete",
          name: "coast",
        }),
      ).rejects.toMatchObject({ code: "library_mismatch" });
      await expect(client.tagGroups("another-library")).rejects.toMatchObject({
        code: "library_mismatch",
      });
      expect(await names()).toEqual(["coast"]);
    });
  });

  describe("making tags and merging groups", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const names = async () =>
        (await client.tags()).map((tag) => tag.name).sort();
      const before = await names();
      const groupsBefore = await client.tagGroups(libraryId);
      const tagsOnSave = (await client.save("save-1")).tags;

      return { client, libraryId, names, before, groupsBefore, tagsOnSave };
    });

    it("makes a tag no Save has", async () => {
      const { client, libraryId } = await shared();
      /** A new tag is listed with no Saves; a second of the same name is refused, not answered as made. */
      await client.organize(libraryId, { kind: "tag.create", name: "tide" });
      expect((await client.tags()).find((tag) => tag.name === "tide")).toEqual(
        expect.objectContaining({ name: "tide", count: 0 }),
      );
      await expect(
        client.organize(libraryId, { kind: "tag.create", name: "Tide" }),
      ).rejects.toThrow("A tag with that name already exists.");
      await expect(
        client.organize(libraryId, { kind: "tag.create", name: "!!!" }),
      ).rejects.toThrow(REMOTE_TAG_NAME_ERROR);
    });

    it("converts a tag to a group", async () => {
      const { client, libraryId, names, before, tagsOnSave } = await shared();
      /** Converting makes a group of that name and takes the tag off its Saves. */
      await client.editTags({
        libraryId,
        id: "save-1",
        add: ["tide"],
        remove: [],
      });
      await client.organize(libraryId, { kind: "tag.toGroup", name: "tide" });
      expect(await names()).toEqual(before);
      expect((await client.save("save-1")).tags).toEqual(tagsOnSave);
      expect(
        (await client.tagGroups(libraryId)).map((group) => group.name),
      ).toContain("tide");
      /** A name no tag has, or one a group already has, is refused before the server makes an empty group. */
      await expect(
        client.organize(libraryId, {
          kind: "tag.toGroup",
          name: "no-such-tag",
        }),
      ).rejects.toThrow("No tag has that name. Choose one from the list.");
      await client.organize(libraryId, { kind: "tag.create", name: "tide" });
      await expect(
        client.organize(libraryId, { kind: "tag.toGroup", name: "tide" }),
      ).rejects.toThrow("A tag group with that name already exists.");
      expect(await names()).toContain("tide");
    });

    it("merges one tag group into another", async () => {
      const { client, libraryId } = await shared();
      /** Merging moves the tags across and removes the group merged from. */
      await client.organize(libraryId, { kind: "group.create", name: "Shore" });
      await client.organize(libraryId, {
        kind: "group.add",
        tag: "tide",
        group: "Shore",
      });
      await client.organize(libraryId, {
        kind: "group.merge",
        from: "Shore",
        to: "tide",
      });
      const merged = await client.tagGroups(libraryId);
      expect(merged.map((group) => group.name)).not.toContain("Shore");
      expect(merged.find((group) => group.name === "tide")?.tagNames).toEqual([
        "tide",
      ]);
      await expect(
        client.organize(libraryId, {
          kind: "group.merge",
          from: "tide",
          to: "tide",
        }),
      ).rejects.toThrow("Choose a different tag group to merge into.");
      await expect(
        client.organize(libraryId, {
          kind: "group.merge",
          from: "tide",
          to: "Shore",
        }),
      ).rejects.toThrow("Tag group not found.");
    });

    it("changes nothing for a wrong token or another Library", async () => {
      const { client, libraryId, names, before, groupsBefore } = await shared();
      /** A wrong token or another Library changes nothing. */
      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      await expect(
        stranger.organize(libraryId, { kind: "tag.create", name: "intruder" }),
      ).rejects.toMatchObject({ kind: "token" });
      for (const change of [
        { kind: "tag.create", name: "intruder" },
        { kind: "tag.toGroup", name: "tide" },
        { kind: "group.merge", from: "tide", to: "Shore" },
      ] as const) {
        await expect(
          client.organize("another-library", change),
        ).rejects.toMatchObject({ code: "library_mismatch" });
      }
      expect(await names()).not.toContain("intruder");

      await client.organize(libraryId, { kind: "group.delete", name: "tide" });
      await client.organize(libraryId, { kind: "tag.delete", name: "tide" });
      expect(await names()).toEqual(before);
      expect(await client.tagGroups(libraryId)).toEqual(groupsBefore);
    });
  });

  describe("listing a folder's and a tag's Saves", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const folder = await client.createFolder(libraryId, "Inbox Tray");
      /** `save-1` is still being fetched, as a link pasted a moment ago is. */
      await client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: [folder.id],
        remove: [],
      });
      await client.editTags({
        libraryId,
        id: "save-1",
        add: ["unfinished"],
        remove: [],
      });
      expect((await client.save("save-1")).status).not.toBe("complete");

      return { client, libraryId, folder };
    });

    it("lists them whatever their status, as the sidebar counts them", async () => {
      const { client, libraryId, folder } = await shared();
      const counted = (await client.folders()).find(
        (entry) => entry.id === folder.id,
      );
      const inFolder = await client.browse(libraryId, {
        kind: "folder",
        id: folder.id,
      });
      expect(inFolder.saves.map((save) => save.id)).toEqual(["save-1"]);
      expect(inFolder.saves).toHaveLength(counted?.count ?? -1);
      expect(inFolder.hasMore).toBe(false);

      const tag = (await client.tags()).find(
        (entry) => entry.name === "unfinished",
      );
      const tagged = await client.browse(libraryId, {
        kind: "tag",
        name: "unfinished",
      });
      expect(tagged.saves.map((save) => save.id)).toEqual(["save-1"]);
      expect(tagged.saves).toHaveLength(tag?.count ?? -1);
    });

    it("lists nothing for a folder or tag that holds nothing", async () => {
      const { client, libraryId, folder } = await shared();
      /** A folder or tag that holds nothing lists nothing, never every Save. */
      const empty = await client.createFolder(libraryId, "Empty Tray");
      expect(
        (await client.browse(libraryId, { kind: "folder", id: empty.id }))
          .saves,
      ).toEqual([]);
      expect(
        (await client.browse(libraryId, { kind: "tag", name: "no-such-tag" }))
          .saves,
      ).toEqual([]);
      await expect(
        client.browse("another-library", { kind: "tag", name: "unfinished" }),
      ).rejects.toMatchObject({ code: "library_mismatch" });

      await client.editTags({
        libraryId,
        id: "save-1",
        add: [],
        remove: ["unfinished"],
      });
      await client.organize(libraryId, {
        kind: "folder.delete",
        id: folder.id,
      });
      await client.organize(libraryId, { kind: "folder.delete", id: empty.id });
    });
  });

  describe("listing the Inbox, Uncategorized, Untagged and Trash", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      /**
       * The server's query lists finished Saves, and an edit to a finished Save wants its metadata
       * file, which these rows don't have. So the Save is marked finished only while it is listed.
       */
      const ids = async (place: RemotePlace) => {
        await listable("save-1", true);
        const page = await client.browse(libraryId, { kind: "place", place });
        await listable("save-1", false);
        return page.saves.map((save) => save.id);
      };
      const database = await getDb();
      const inInbox = (id: string, state: "review" | null) =>
        database
          .update(saves)
          .set({ inboxState: state })
          .where(eq(saves.id, id))
          .run();

      /** Earlier tests leave tags and folders on the Save; they are taken off here and put back at the end. */
      const before = await client.save("save-1");
      if (before.tags.length > 0) {
        await client.editTags({
          libraryId,
          id: "save-1",
          add: [],
          remove: before.tags,
        });
      }
      if (before.folderIds.length > 0) {
        await client.edit(libraryId, {
          kind: "folders",
          id: "save-1",
          add: [],
          remove: before.folderIds,
        });
      }
      const folder = await client.createFolder(libraryId, "Sorted");
      return { client, libraryId, ids, inInbox, before, folder };
    });

    it("lists a Save with no tag and no folder as Untagged and Uncategorized", async () => {
      const { ids } = await shared();
      expect(await ids("untagged")).toContain("save-1");
      expect(await ids("uncategorized")).toContain("save-1");
      expect(await ids("inbox")).not.toContain("save-1");
      expect(await ids("trash")).not.toContain("save-1");
    });

    it("lists a filed, tagged Save waiting for review in the Inbox only", async () => {
      const { client, libraryId, ids, inInbox, folder } = await shared();
      await client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: [folder.id],
        remove: [],
      });
      await client.editTags({
        libraryId,
        id: "save-1",
        add: ["sorted"],
        remove: [],
      });
      inInbox("save-1", "review");
      expect(await ids("untagged")).not.toContain("save-1");
      expect(await ids("uncategorized")).not.toContain("save-1");
      expect(await ids("inbox")).toEqual(["save-1"]);
    });

    it("lists Trash, and refuses every place for a wrong token or another Library", async () => {
      const { client, libraryId, ids } = await shared();
      /** Trash lists what was moved there, marked as in Trash, and nothing else. */
      await client.edit(libraryId, { kind: "trash", id: "save-1" });
      const trashed = await client.browse(libraryId, {
        kind: "place",
        place: "trash",
      });
      expect(trashed.saves.map((save) => save.id)).toEqual(["save-1"]);
      expect(trashed.saves[0]?.deletedAt).toEqual(expect.any(Number));
      expect(await ids("inbox")).toEqual([]);

      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      /** One wrong token is enough here: the server counts them, and stops answering after a few. */
      await expect(
        stranger.browse(libraryId, { kind: "place", place: "trash" }),
      ).rejects.toMatchObject({ kind: "token" });
      for (const place of REMOTE_PLACES) {
        await expect(
          client.browse("another-library", { kind: "place", place }),
        ).rejects.toMatchObject({ kind: "response" });
      }
    });

    it("takes a restored Save out of Trash", async () => {
      const { client, libraryId, ids, inInbox, before, folder } =
        await shared();
      /** Restore brings it back out of Trash, as the window's button does. */
      expect(
        await client.editMany(libraryId, { kind: "restore", ids: ["save-1"] }),
      ).toEqual({ changed: 1, ids: ["save-1"], missing: 0 });
      expect(await ids("trash")).toEqual([]);

      inInbox("save-1", null);
      await client.editTags({
        libraryId,
        id: "save-1",
        add: before.tags,
        remove: ["sorted"],
      });
      await client.organize(libraryId, {
        kind: "folder.delete",
        id: folder.id,
      });
      if (before.folderIds.length > 0) {
        await client.edit(libraryId, {
          kind: "folders",
          id: "save-1",
          add: before.folderIds,
          remove: [],
        });
      }
      expect((await client.save("save-1")).tags).toEqual(before.tags);
    });
  });

  describe("listing by folder, tag and Smart Folder", () => {
    /** Set up by the first case that runs and shared by the rest, which run in order on the one server. */
    const shared = once(async () => {
      const client = createRemoteLibraryClient({
        address,
        token: SERVER_TOKEN,
      });
      const { libraryId } = await client.info();
      const ids = async (scope: Parameters<typeof client.browse>[1]) =>
        (await client.browse(libraryId, scope)).saves.map((save) => save.id);
      const folder = await client.createFolder(libraryId, "Slipway");
      await client.edit(libraryId, {
        kind: "folders",
        id: "save-1",
        add: [folder.id],
        remove: [],
      });
      await client.editTags({
        libraryId,
        id: "save-1",
        add: ["granite"],
        remove: [],
      });
      await listable("save-1", true);
      await client.organize(libraryId, {
        kind: "view.create",
        name: "Stone",
        from: { kind: "tag", name: "granite" },
      });
      await client.organize(libraryId, {
        kind: "view.create",
        name: "On the Slipway",
        from: { kind: "folder", id: folder.id },
      });
      const named = async (name: string) =>
        (await client.views()).find((view) => view.name === name);
      const stone = await named("Stone");
      const slipway = await named("On the Slipway");
      if (!stone || !slipway) throw new Error("The Smart Folders weren't made");
      return { client, libraryId, ids, folder, named, stone, slipway };
    });

    it("lists the Saves in a folder, with a tag and in a Smart Folder", async () => {
      const { ids, folder, stone, slipway } = await shared();
      expect(await ids({ kind: "folder", id: folder.id })).toEqual(["save-1"]);
      expect(await ids({ kind: "tag", name: "granite" })).toEqual(["save-1"]);

      expect(stone.kind).toBe("smart_folder");
      expect(await ids({ kind: "view", id: stone.id })).toEqual(["save-1"]);
      expect(await ids({ kind: "view", id: slipway.id })).toEqual(["save-1"]);
    });

    it("follows a Smart Folder's filter, and renames it", async () => {
      const { client, libraryId, ids, named, stone } = await shared();
      /** A Smart Folder follows its filter: untag the Save and it leaves. */
      await listable("save-1", false);
      await client.editTags({
        libraryId,
        id: "save-1",
        add: [],
        remove: ["granite"],
      });
      await listable("save-1", true);
      expect(await ids({ kind: "view", id: stone.id })).toEqual([]);

      await client.organize(libraryId, {
        kind: "view.rename",
        id: stone.id,
        name: "Rock",
      });
      expect((await named("Rock"))?.id).toBe(stone.id);
    });

    it("refuses a wrong token or another Library, and removes a Smart Folder keeping its Saves", async () => {
      const { client, libraryId, folder, named, stone, slipway } =
        await shared();
      const stranger = createRemoteLibraryClient({ address, token: "wrong" });
      await expect(
        stranger.browse(libraryId, { kind: "view", id: stone.id }),
      ).rejects.toMatchObject({ kind: "token" });
      await expect(
        stranger.organize(libraryId, { kind: "view.delete", id: stone.id }),
      ).rejects.toMatchObject({ kind: "token" });
      await expect(
        client.browse("another-library", { kind: "folder", id: folder.id }),
      ).rejects.toMatchObject({ kind: "response" });
      await expect(
        client.organize("another-library", {
          kind: "view.delete",
          id: stone.id,
        }),
      ).rejects.toMatchObject({ code: "library_mismatch" });
      expect(await named("Rock")).toBeDefined();

      /** Removing a Smart Folder keeps the Saves it showed. */
      await client.organize(libraryId, { kind: "view.delete", id: stone.id });
      await client.organize(libraryId, { kind: "view.delete", id: slipway.id });
      expect(await client.views()).toEqual([]);
      await expect(
        client.browse(libraryId, { kind: "view", id: stone.id }),
      ).rejects.toThrow("That Smart Folder is no longer on the server.");
      expect((await client.save("save-1")).folderIds).toContain(folder.id);
      await listable("save-1", false);
    });
  });

  it("makes a Smart Folder from rules and replaces its rules, and nothing else, through the server", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const ids = async (id: string) =>
      (await client.browse(libraryId, { kind: "view", id })).saves.map(
        (save) => save.id,
      );
    await client.editTags({
      libraryId,
      id: "save-1",
      add: ["basalt"],
      remove: [],
    });
    await listable("save-1", true);

    await client.organize(libraryId, {
      kind: "view.create",
      name: "Dark Stone",
      from: { kind: "rules", query: tagged("basalt") },
    });
    const made = (await client.views()).find(
      (view) => view.name === "Dark Stone",
    );
    if (!made) throw new Error("The Smart Folder wasn't made");
    expect(made).toMatchObject({ kind: "smart_folder", parentId: null });
    expect(made.query).toMatchObject(tagged("basalt"));
    expect(await ids(made.id)).toEqual(["save-1"]);

    await client.organize(libraryId, {
      kind: "view.update",
      id: made.id,
      query: tagged("no save has this"),
    });
    const [after] = await client.views();
    expect(after).toMatchObject({
      id: made.id,
      name: "Dark Stone",
      kind: "smart_folder",
      parentId: null,
      sortKey: made.sortKey,
      sortDir: made.sortDir,
    });
    expect(after?.query).toMatchObject(tagged("no save has this"));
    expect(await ids(made.id)).toEqual([]);

    /** The server checks the rules itself, and answers a view it doesn't have as an error. */
    for (const query of [
      { combinator: "xor", rules: [] },
      "everything",
      null,
    ]) {
      const refused = await call("/preview", {
        operation: "savedViews.setRules",
        arguments: { id: made.id, query },
      });
      expect(refused.status).not.toBe(200);
    }
    await expect(
      client.organize(libraryId, {
        kind: "view.update",
        id: "missing",
        query: tagged("basalt"),
      }),
    ).rejects.toThrow("That Smart Folder is no longer on the server.");
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    await expect(
      stranger.organize(libraryId, {
        kind: "view.update",
        id: made.id,
        query: tagged("basalt"),
      }),
    ).rejects.toMatchObject({ kind: "token" });
    await expect(
      client.organize("another-library", {
        kind: "view.update",
        id: made.id,
        query: tagged("basalt"),
      }),
    ).rejects.toMatchObject({ code: "library_mismatch" });
    expect((await client.views())[0]?.query).toMatchObject(
      tagged("no save has this"),
    );

    await client.organize(libraryId, { kind: "view.delete", id: made.id });
    await listable("save-1", false);
    await client.editTags({
      libraryId,
      id: "save-1",
      add: [],
      remove: ["basalt"],
    });
  });

  it("never merges on a rename, and merges only into another tag that exists", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    /** Tags on a Save; an earlier test's tag stays listed with no Saves. */
    const names = async () =>
      (await client.tags())
        .filter((tag) => tag.count > 0)
        .map((tag) => tag.name)
        .sort();
    const before = (await client.save("save-1")).tags;
    await client.editTags({
      libraryId,
      id: "save-1",
      add: ["alpha", "beta"],
      remove: before,
    });
    expect(await names()).toEqual(["alpha", "beta"]);

    /** The server would merge these two; the window asks for a merge by name instead. */
    await expect(
      client.organize(libraryId, {
        kind: "tag.rename",
        from: "alpha",
        to: "Beta",
      }),
    ).rejects.toThrow("A tag with that name already exists.");
    /** The server would rename "alpha" to the typo on every Save. */
    await expect(
      client.organize(libraryId, {
        kind: "tag.merge",
        from: ["alpha"],
        to: "betta",
      }),
    ).rejects.toThrow("No tag has that name.");
    await expect(
      client.organize(libraryId, {
        kind: "tag.merge",
        from: ["alpha"],
        to: "Alpha",
      }),
    ).rejects.toThrow("Choose a different tag to merge into.");
    await expect(
      client.organize(libraryId, {
        kind: "tag.rename",
        from: "alpha",
        to: "!",
      }),
    ).rejects.toThrow("Enter a tag name with letters or numbers.");
    expect(await names()).toEqual(["alpha", "beta"]);
    expect((await client.save("save-1")).tags.sort()).toEqual([
      "alpha",
      "beta",
    ]);

    /** The same name once stored, and a tag that isn't there, change nothing and say so. */
    expect(
      await client.organize(libraryId, {
        kind: "tag.rename",
        from: "alpha",
        to: "alpha!",
      }),
    ).toEqual({ affected: 0 });
    expect(
      await client.organize(libraryId, { kind: "tag.delete", name: "gone" }),
    ).toEqual({ affected: 0 });

    /** The server strips what a tag name can't hold. */
    const renamed = await client.organize(libraryId, {
      kind: "tag.rename",
      from: "alpha",
      to: "R&D",
    });
    expect(renamed.affected).toBeGreaterThan(0);
    expect(await names()).toEqual(["RD", "beta"]);

    const merged = await client.organize(libraryId, {
      kind: "tag.merge",
      from: ["RD"],
      to: "beta",
    });
    expect(merged.affected).toBeGreaterThan(0);
    expect(await names()).toEqual(["beta"]);
    expect((await client.save("save-1")).tags).toEqual(["beta"]);
  });

  it("refuses a second tag group of the same name", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    await client.organize(libraryId, { kind: "group.create", name: "Docks" });
    await expect(
      client.organize(libraryId, { kind: "group.create", name: "docks" }),
    ).rejects.toThrow("A tag group with that name already exists.");
    expect(
      (await client.tagGroups(libraryId)).map((group) => group.name),
    ).toEqual(["Docks"]);
    await client.organize(libraryId, { kind: "group.delete", name: "Docks" });
  });

  it("removes a parent with its subfolders and sends no Save to Trash", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const parent = await client.createFolder(libraryId, "Drafts");
    for (const name of ["Inked", "Pencil"]) {
      await client.organize(libraryId, {
        kind: "folder.create",
        name,
        parentId: parent.id,
      });
    }
    const children = (await client.folders()).filter(
      (folder) => folder.parentId === parent.id,
    );
    expect(children.map((folder) => folder.name).sort()).toEqual([
      "Inked",
      "Pencil",
    ]);
    const [inked] = children;
    if (!inked) throw new Error("The subfolders weren't made");
    await client.edit(libraryId, {
      kind: "folders",
      id: "save-1",
      add: [parent.id, inked.id],
      remove: [],
    });

    await client.organize(libraryId, { kind: "folder.delete", id: parent.id });
    const names = (await client.folders()).map((folder) => folder.name);
    for (const name of ["Drafts", "Inked", "Pencil"]) {
      expect(names).not.toContain(name);
    }
    const kept = await client.save("save-1");
    expect(kept.deletedAt).toBeNull();
    expect(kept.folderIds).not.toContain(parent.id);
    expect(kept.folderIds).not.toContain(inked.id);
  });

  it("deletes no Save for good whatever folders.delete is sent", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const folder = await client.createFolder(libraryId, "Scrap");
    await client.edit(libraryId, {
      kind: "folders",
      id: "save-1",
      add: [folder.id],
      remove: [],
    });
    /** Sent straight to the server, as another client could, with every argument that might ask for more. */
    const request = {
      operation: "folders.delete",
      arguments: {
        id: folder.id,
        trashContainedSaves: true,
        permanent: true,
        purge: true,
        deleteFiles: true,
      },
    };
    const preview = await call("/preview", request);
    const { data } = z
      .object({ data: z.object({ token: z.string() }) })
      .parse(await preview.json());
    const run = await fetch(`${address}/api/v2/operations/run`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SERVER_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...request, token: data.token }),
    });
    expect(run.status).toBe(200);

    /** The most it does is Trash, and the Save comes back from there. */
    const trashed = await client.save("save-1");
    expect(trashed.deletedAt).toEqual(expect.any(Number));
    await client.edit(libraryId, { kind: "restore", id: "save-1" });
    expect((await client.save("save-1")).deletedAt).toBeNull();
    expect((await client.list(0)).saves.map((save) => save.id)).toContain(
      "save-1",
    );
  });

  it("changes no folder for a wrong token or another Library", async () => {
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    const folder = await client.createFolder(libraryId, "Keep");
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    for (const change of [
      { kind: "folder.rename", id: folder.id, name: "Taken" },
      { kind: "folder.delete", id: folder.id },
    ] as const) {
      await expect(stranger.organize(libraryId, change)).rejects.toMatchObject({
        kind: "token",
      });
      await expect(
        client.organize("another-library", change),
      ).rejects.toMatchObject({ code: "library_mismatch" });
    }
    expect((await client.folders()).map((entry) => entry.name)).toContain(
      "Keep",
    );
    await expect(
      client.organize(libraryId, {
        kind: "folder.rename",
        id: "no-such-folder",
        name: "Ghost",
      }),
    ).rejects.toThrow("Folder not found.");
  });

  it("makes no folder for a wrong token or another Library", async () => {
    const before = await folderCount();
    const stranger = createRemoteLibraryClient({ address, token: "wrong" });
    await expect(stranger.createFolder("any", "Slip")).rejects.toMatchObject({
      kind: "token",
    });
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    await expect(
      client.createFolder("another-library", "Slip"),
    ).rejects.toMatchObject({ code: "library_mismatch" });
    expect(await folderCount()).toBe(before);
  });

  it("offers only the operations the server names", async () => {
    const listed = await answer(await call(""));
    expect(listed.data?.map((entry) => entry.name)).toEqual([
      ...SERVER_OPERATIONS,
    ]);
    for (const operation of [
      "saves.emptyTrash",
      "saves.bulkEdit",
      "settings.setPrefs",
      "library.switchTo",
      "conversion.compressVideos",
      "folders.createBatch",
      "savedViews.update",
      "savedViews.renameBatch",
      "tags.update",
    ]) {
      for (const path of ["/preview", "/run"]) {
        const response = await call(path, { operation, arguments: {} });
        expect((await answer(response)).error?.code).toBe(
          "operation_not_found",
        );
      }
    }
  });

  it("runs nothing that wasn't previewed, and makes no folder without a name", async () => {
    const before = await folderCount();
    const unpreviewed = await call("/run", {
      operation: "folders.create",
      arguments: { name: "Slip", parentId: null, color: null },
    });
    expect((await answer(unpreviewed)).error?.code).toBe("stale_preview");

    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    const { libraryId } = await client.info();
    await expect(client.createFolder(libraryId, "  ")).rejects.toBeInstanceOf(
      RemoteLibraryError,
    );
    expect(await folderCount()).toBe(before);
  });

  it("says so when the server is too old to create folders", async () => {
    registerPondOperations({ operations: [], libraryId: () => "" });
    const client = createRemoteLibraryClient({ address, token: SERVER_TOKEN });
    await expect(client.createFolder("any", "Slip")).rejects.toThrow(
      "This server can't make that change. Update Pond on the server.",
    );
    registerServerOperations();
  });
});

function reply(status: number, body: string): typeof fetch {
  return async () =>
    new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    });
}

/** A Save as the server lists it. */
function listed(id: string, extra: Partial<ApiSave> = {}): ApiSave {
  return {
    id,
    libraryId: "lib-1",
    source: "web",
    url: `https://example.com/${id}`,
    title: id,
    description: null,
    author: null,
    siteName: null,
    tags: [],
    folderIds: [],
    note: null,
    rating: null,
    favorite: false,
    kind: "link",
    status: "complete",
    savedAt: 1_700_000_000_000,
    publishedAt: null,
    deletedAt: null,
    media: { files: 0, width: null, height: null, duration: null, bytes: null },
    thumbnail: false,
    text: { caption: false, ocr: false, transcript: false },
    ...extra,
  };
}

interface Asked {
  path: string;
  body: Record<string, JsonValue>;
}

const AskedBody = z.record(z.string(), z.json());

/** A tag filter, as a Smart Folder or a group holds it. */
function tagRule(value: string) {
  return {
    combinator: "and",
    rules: [{ field: "tags", operator: "some", value: [value] }],
  };
}

/**
 * A server whose every answer comes from `answer`, keeping what it was asked in `asked`.
 * A request `fails` picks is answered as a server error.
 */
function scripted(
  asked: Array<Asked>,
  answer: (request: Asked) => JsonValue,
  fails: (request: Asked) => boolean = () => false,
  meta: JsonValue = {},
): typeof fetch {
  return async (input, init) => {
    const request = {
      path: new URL(String(input)).pathname.replace("/api/v2", ""),
      body: AskedBody.parse(JSON.parse(String(init?.body ?? "{}"))),
    };
    asked.push(request);
    return fails(request)
      ? new Response(
          JSON.stringify({
            status: "error",
            error: { code: "internal_error", message: "Unknown operator" },
          }),
          { status: 500, headers: { "content-type": "application/json" } },
        )
      : new Response(
          JSON.stringify({ status: "success", data: answer(request), meta }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
  };
}

describe("remote Library client lists", () => {
  it("asks for one page of a folder and says when there are more Saves", async () => {
    const full = Array.from({ length: REMOTE_BROWSE_LIMIT }, (_, index) =>
      listed(`save-${index}`, { folderIds: ["folder-1"] }),
    );
    const asked: Array<Asked> = [];
    const fetcher = scripted(asked, () => full, undefined, {
      folderId: "folder-1",
    });
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: fetcher,
    });
    const page = await client.browse("lib-1", {
      kind: "folder",
      id: "folder-1",
    });
    expect(page.saves).toHaveLength(REMOTE_BROWSE_LIMIT);
    expect(page.hasMore).toBe(true);
    expect(asked).toEqual([
      {
        path: "/saves/get",
        body: {
          libraryId: "lib-1",
          limit: REMOTE_BROWSE_LIMIT,
          folderId: "folder-1",
        },
      },
    ]);
  });

  it("isn't fooled by an older server whose first page happens to sit in the folder", async () => {
    const full = Array.from({ length: REMOTE_BROWSE_LIMIT }, (_, index) =>
      listed(`save-${index}`, { folderIds: ["folder-1"] }),
    );
    const asked: Array<Asked> = [];
    /** It ignores the filter, so nothing in its answer names the folder. */
    const fetcher = scripted(asked, ({ path }) =>
      path === "/saves/get"
        ? full
        : {
            ids: ["save-0"],
            saves: [listed("save-0", { folderIds: ["folder-1"] })],
            total: 1,
            nextCursor: null,
            libraryId: "lib-1",
            revision: 1,
          },
    );
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: fetcher,
    });
    const page = await client.browse("lib-1", {
      kind: "folder",
      id: "folder-1",
    });
    expect(asked.map((request) => request.path)).toEqual([
      "/saves/get",
      "/library/query",
    ]);
    expect(page.saves.map((save) => save.id)).toEqual(["save-0"]);
    expect(page.hasMore).toBe(false);
  });

  it("asks an older server, which lists every Save, the way it understands", async () => {
    const asked: Array<Asked> = [];
    const fetcher = scripted(asked, ({ path }) =>
      path === "/saves/get"
        ? [listed("save-1", { tags: ["coast"] }), listed("save-2")]
        : {
            ids: ["save-1"],
            saves: [listed("save-1", { tags: ["coast"] })],
            total: 1,
            nextCursor: null,
            libraryId: "lib-1",
            revision: 1,
          },
    );
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: fetcher,
    });
    const page = await client.browse("lib-1", { kind: "tag", name: "coast" });
    expect(page.saves.map((save) => save.id)).toEqual(["save-1"]);
    expect(asked.map((request) => request.path)).toEqual([
      "/saves/get",
      "/library/query",
    ]);
    expect(asked[1]?.body.scope).toEqual({ tag: "coast" });
  });

  it("narrows a Smart Folder by every group it sits in, and says when it holds more than a page", async () => {
    const view = (id: string, kind: string, parentId: string | null) => ({
      id,
      name: id,
      kind,
      parentId,
      query: tagRule(id),
      sortKey: "savedAt",
      sortDir: "desc",
    });
    const asked: Array<Asked> = [];
    const fetcher = scripted(asked, ({ path }) =>
      path === "/library/views"
        ? [
            view("outer", "group", null),
            view("inner", "group", "outer"),
            view("leaf", "smart_folder", "inner"),
            view("other", "smart_folder", null),
          ]
        : {
            ids: ["save-1"],
            saves: [listed("save-1")],
            total: 900,
            nextCursor: { value: 1, id: "save-1", libraryId: "lib-1" },
            libraryId: "lib-1",
            revision: 1,
          },
    );
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: fetcher,
    });
    /** Groups aren't offered as Smart Folders. */
    expect((await client.views()).map((entry) => entry.id)).toEqual([
      "leaf",
      "other",
    ]);

    const page = await client.browse("lib-1", { kind: "view", id: "leaf" });
    expect(page.hasMore).toBe(true);
    const query = asked.at(-1);
    expect(query?.path).toBe("/library/query");
    expect(query?.body).toMatchObject({
      libraryId: "lib-1",
      include: ["saves"],
      limit: REMOTE_BROWSE_LIMIT,
      sortKey: "savedAt",
      sortDir: "desc",
      query: {
        combinator: "and",
        rules: [tagRule("leaf"), tagRule("inner"), tagRule("outer")],
      },
    });
  });

  it("says a Smart Folder the server can't run can't be opened here", async () => {
    const fetcher = scripted(
      [],
      () => [
        {
          id: "odd",
          name: "Odd",
          kind: "smart_folder",
          parentId: null,
          query: { combinator: "and", rules: [] },
          sortKey: "savedAt",
          sortDir: "desc",
        },
      ],
      ({ path }) => path === "/library/query",
    );
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: fetcher,
    });
    await expect(
      client.browse("lib-1", { kind: "view", id: "odd" }),
    ).rejects.toThrow(REMOTE_VIEW_UNOPENABLE_ERROR);
  });
});

describe("remote Library client responses", () => {
  it("passes on what the server's guard says to change", async () => {
    const client = createRemoteLibraryClient({
      address: "http://pond.example.com:41620",
      token: SERVER_TOKEN,
      fetch: reply(
        403,
        JSON.stringify({
          status: "error",
          error: {
            code: "forbidden",
            message:
              "This server doesn't answer to that host name. Start it with --allow-host for each name clients use.",
          },
        }),
      ),
    });
    await expect(client.list(0)).rejects.toMatchObject({
      kind: "refused",
      message: expect.stringContaining("--allow-host"),
    });
  });

  it("tells a web page apart from a Pond server", async () => {
    const client = createRemoteLibraryClient({
      address: "https://example.com",
      token: SERVER_TOKEN,
      fetch: reply(200, "<html></html>"),
    });
    await expect(client.info()).rejects.toMatchObject({ kind: "not-pond" });
  });
});
