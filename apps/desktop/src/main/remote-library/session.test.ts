import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RemoteSave } from "../../shared/remote-library-contracts";
import { createKeychain } from "../keychain";
import type { KeychainPort } from "../keychain";
import { RemoteLibraryError } from "./client";
import type { RemoteLibraryClient, RemoteLibraryClientOptions } from "./client";
import { createServerStore } from "./connection";
import { createRemoteSession, linkToSave } from "./session";

const TOKEN = "server-token-0123456789abcdef0123456789";

let userData = "";

function keychainPort(): KeychainPort {
  return {
    platform: "darwin",
    userDataPath: () => userData,
    encryptionAvailable: () => true,
    protect: (value) =>
      Buffer.from(`sealed:${Buffer.from(value).toString("base64")}`),
    unprotect: (value) =>
      Buffer.from(
        value.toString().slice("sealed:".length),
        "base64",
      ).toString(),
  };
}

function remoteSave(id: string, tags: Array<string>): RemoteSave {
  return {
    id,
    libraryId: "lib-1",
    source: "web",
    url: "https://example.com/post",
    title: "Harbour lights",
    description: null,
    author: null,
    siteName: null,
    tags,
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
  };
}

/** A server that answers only to `TOKEN`, and only while `online`. */
function fakeServer() {
  const enqueued: Array<string> = [];
  const tagEdits: Array<object> = [];
  const edits: Array<object> = [];
  const alreadyMoved: Array<string> = [];
  const server = {
    online: true,
    enqueued,
    tagEdits,
    edits,
    libraryId: "lib-1",
    /** Saves another client already moved, which an edit to several Saves leaves alone. */
    alreadyMoved,
    /** How many times the tag groups were read, which takes two requests each. */
    groupReads: 0,
    /** Set to make reading a Save back time out, as a slow network would. */
    rereadFails: false,
  };
  const createClient = (
    options: RemoteLibraryClientOptions,
  ): RemoteLibraryClient => {
    const reach = async () => {
      if (!server.online) {
        throw new RemoteLibraryError("Pond couldn't reach it.", "unreachable");
      }
      if (options.token !== TOKEN) {
        throw new RemoteLibraryError("Wrong token.", "token", "unauthorized");
      }
    };
    return {
      async info() {
        await reach();
        return {
          address: options.address,
          libraryName: "Studio",
          libraryId: "lib-1",
          version: "1.0.0",
          saveCount: 3,
        };
      },
      async list() {
        await reach();
        return { saves: [], hasMore: false };
      },
      async search() {
        await reach();
        return { saves: [], hasMore: false };
      },
      async text(id) {
        await reach();
        return {
          id,
          title: null,
          description: "",
          note: "",
          caption: "",
          ocr: "",
          transcript: "",
        };
      },
      async thumbnail() {
        await reach();
        return { type: "image/webp", bytes: new Uint8Array([1, 2, 3]) };
      },
      async enqueue(url) {
        await reach();
        enqueued.push(url);
        return { id: "save-new", created: true };
      },
      async save(id) {
        await reach();
        if (server.rereadFails) {
          throw new RemoteLibraryError(
            "Pond couldn't reach it.",
            "unreachable",
          );
        }
        return remoteSave(id, ["coast"]);
      },
      async editTags(edit) {
        await reach();
        if (edit.libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        tagEdits.push(edit);
      },
      async edit(libraryId, change) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        edits.push(change);
      },
      async editMany(libraryId, change) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        /** As the real client does, it names the Saves it moved, which can be fewer than asked for. */
        const ids = change.ids.filter(
          (id) => !server.alreadyMoved.includes(id),
        );
        return {
          changed: ids.length,
          ids,
          missing: 0,
        };
      },
      async views() {
        await reach();
        return [
          {
            id: "view-1",
            name: "Picks",
            kind: "smart_folder",
            parentId: null,
            query: { combinator: "and" as const, rules: [] },
            sortKey: "savedAt",
            sortDir: "desc" as const,
          },
        ];
      },
      async browse(libraryId) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        return { saves: [], hasMore: false };
      },
      async tags() {
        await reach();
        return [{ name: "coast", count: 2, starred: false }];
      },
      async tagGroups(libraryId) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        server.groupReads += 1;
        return [{ name: "Places", tagNames: ["coast"] }];
      },
      async organize(libraryId, change) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        edits.push(change);
        return { affected: change.kind.startsWith("tag.") ? 2 : null };
      },
      async createFolder(libraryId, name) {
        await reach();
        if (libraryId !== server.libraryId) {
          throw new RemoteLibraryError(
            "The server now serves a different Library.",
            "response",
            "library_mismatch",
          );
        }
        return {
          id: "folder-new",
          name,
          parentId: null,
          color: null,
          count: 0,
        };
      },
      async folders() {
        await reach();
        return [
          {
            id: "folder-1",
            name: "Coast",
            parentId: null,
            color: null,
            count: 2,
          },
        ];
      },
    };
  };
  return { server, createClient };
}

describe("remote Library session", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  const session = (
    createClient: ReturnType<typeof fakeServer>["createClient"],
  ) =>
    createRemoteSession({ store: createServerStore(keychain), createClient });

  it("connects, keeps the token in the keychain and reconnects on the next launch", async () => {
    const { createClient } = fakeServer();
    const first = session(createClient);
    expect(await first.state()).toEqual({ status: "disconnected" });

    const connected = await first.connect({
      address: "100.64.0.2",
      token: TOKEN,
    });
    expect(connected).toMatchObject({
      ok: true,
      server: { address: "http://100.64.0.2:41620", libraryName: "Studio" },
    });
    const secrets = await readFile(join(userData, "secrets.json"), "utf8");
    expect(secrets).toContain("so.pond.desktop:remote-server");
    expect(secrets).not.toContain(TOKEN);

    const relaunched = session(createClient);
    expect(await relaunched.state()).toMatchObject({
      status: "connected",
      server: { address: "http://100.64.0.2:41620" },
    });
  });

  it("remembers nothing when the server refuses the token", async () => {
    const { createClient } = fakeServer();
    const remote = session(createClient);
    expect(
      await remote.connect({ address: "100.64.0.2", token: "wrong" }),
    ).toEqual({ ok: false, error: "Wrong token." });
    expect(await keychain.getSecret("remote-server")).toBeNull();
    expect(await remote.list(0)).toEqual({
      ok: false,
      error: "Connect to a server first.",
    });
  });

  it("offers to retry or forget a remembered server that doesn't answer", async () => {
    const { server, createClient } = fakeServer();
    await session(createClient).connect({ address: "pond.lan", token: TOKEN });
    server.online = false;

    const remote = session(createClient);
    expect(await remote.state()).toEqual({
      status: "unreachable",
      address: "http://pond.lan:41620",
      message: "Pond couldn't reach it.",
    });
    server.online = true;
    expect(await remote.state()).toMatchObject({ status: "connected" });

    await remote.disconnect();
    expect(await remote.state()).toEqual({ status: "disconnected" });
    expect(await keychain.getSecret("remote-server")).toBeNull();
  });

  it("saves web links to the server and hands thumbnails over as data URLs", async () => {
    const { server, createClient } = fakeServer();
    const remote = session(createClient);
    await remote.connect({ address: "pond.lan", token: TOKEN });

    expect(await remote.save("example.com/post")).toEqual({
      ok: true,
      id: "save-new",
      created: true,
    });
    expect(server.enqueued).toEqual(["https://example.com/post"]);
    expect(await remote.save("javascript:alert(1)")).toMatchObject({
      ok: false,
    });
    expect(await remote.thumbnail("save-new")).toBe(
      "data:image/webp;base64,AQID",
    );
  });
});

describe("remote Library session tag edits", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("edits nothing before a server is connected", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    expect(
      await remote.editTags({ id: "save-1", add: ["coast"], remove: [] }),
    ).toEqual({ ok: false, error: "Connect to a server first." });
    expect(server.tagEdits).toEqual([]);
  });

  it("sends the edit for the Library it connected to and returns the Save the server holds", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    await remote.connect({ address: "pond.lan", token: TOKEN });

    expect(
      await remote.editTags({ id: "save-1", add: ["coast"], remove: ["old"] }),
    ).toMatchObject({ ok: true, save: { id: "save-1", tags: ["coast"] } });
    expect(server.tagEdits).toEqual([
      { libraryId: "lib-1", id: "save-1", add: ["coast"], remove: ["old"] },
    ]);

    expect(await remote.createFolder("Quay")).toMatchObject({
      ok: true,
      folder: { id: "folder-new", name: "Quay" },
    });

    expect(await remote.tags()).toEqual({
      ok: true,
      tags: [{ name: "coast", count: 2, starred: false }],
      groups: [{ name: "Places", tagNames: ["coast"] }],
    });

    expect(await remote.views()).toEqual({
      ok: true,
      views: [
        {
          id: "view-1",
          name: "Picks",
          query: { combinator: "and", rules: [] },
          grouped: false,
        },
      ],
    });
    expect(await remote.browse({ kind: "view", id: "view-1" })).toEqual({
      ok: true,
      saves: [],
      hasMore: false,
    });

    expect(
      await remote.editMany({ kind: "trash", ids: ["save-1", "save-2"] }),
    ).toEqual({
      ok: true,
      changed: 2,
      ids: ["save-1", "save-2"],
      missing: 0,
    });

    /** A Save someone else already moved isn't reported as moved by this edit. */
    server.alreadyMoved = ["save-2"];
    expect(
      await remote.editMany({ kind: "trash", ids: ["save-1", "save-2"] }),
    ).toEqual({ ok: true, changed: 1, ids: ["save-1"], missing: 0 });
    server.alreadyMoved = [];

    server.libraryId = "lib-2";
    expect(await remote.browse({ kind: "view", id: "view-1" })).toMatchObject({
      ok: false,
    });
    expect(
      await remote.editMany({ kind: "trash", ids: ["save-1", "save-2"] }),
    ).toMatchObject({ ok: false });
    expect(
      await remote.organize({
        kind: "folder.delete",
        id: "folder-1",
      }),
    ).toEqual({
      ok: false,
      error: "The server now serves a different Library.",
    });
    expect(await remote.createFolder("Slip")).toEqual({
      ok: false,
      error: "The server now serves a different Library.",
    });
    expect(
      await remote.editTags({ id: "save-1", add: ["night"], remove: [] }),
    ).toEqual({
      ok: false,
      error: "The server now serves a different Library.",
    });
    expect(server.tagEdits).toHaveLength(1);
  });
});

describe("remote Library session edits", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("edits and lists nothing before a server is connected", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    const refused = { ok: false, error: "Connect to a server first." };
    expect(await remote.edit({ kind: "trash", id: "save-1" })).toEqual(refused);
    expect(await remote.folders()).toEqual(refused);
    expect(await remote.createFolder("Quay")).toEqual(refused);
    expect(await remote.tags()).toEqual(refused);
    expect(await remote.views()).toEqual(refused);
    expect(await remote.editMany({ kind: "trash", ids: ["save-1"] })).toEqual(
      refused,
    );
    expect(await remote.browse({ kind: "tag", name: "coast" })).toEqual(
      refused,
    );
    expect(
      await remote.organize({ kind: "folder.rename", id: "f", name: "Quay" }),
    ).toEqual(refused);
    expect(server.edits).toEqual([]);
  });

  it("sends each edit for the Library it connected to", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    await remote.connect({ address: "pond.lan", token: TOKEN });

    expect(
      await remote.edit({ kind: "rating", id: "save-1", rating: 4 }),
    ).toMatchObject({ ok: true, save: { id: "save-1" } });
    expect(await remote.folders()).toMatchObject({
      ok: true,
      folders: [{ id: "folder-1", name: "Coast" }],
    });
    expect(server.edits).toEqual([{ kind: "rating", id: "save-1", rating: 4 }]);

    server.libraryId = "lib-2";
    expect(await remote.edit({ kind: "trash", id: "save-1" })).toEqual({
      ok: false,
      error: "The server now serves a different Library.",
    });
    expect(server.edits).toHaveLength(1);
  });
});

describe("remote Library session edit outcomes", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("reports an applied edit as applied when the Save can't be read back", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    await remote.connect({ address: "pond.lan", token: TOKEN });
    server.rereadFails = true;

    expect(
      await remote.editTags({ id: "save-1", add: ["coast"], remove: [] }),
    ).toEqual({ ok: true, save: null });
    expect(await remote.edit({ kind: "trash", id: "save-1" })).toEqual({
      ok: true,
      save: null,
    });
    expect(server.tagEdits).toHaveLength(1);
    expect(server.edits).toEqual([{ kind: "trash", id: "save-1" }]);
  });
});

describe("remote Library session tag groups", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("reads the groups once across refreshes, and again after a change made here", async () => {
    const { server, createClient } = fakeServer();
    const remote = createRemoteSession({
      store: createServerStore(keychain),
      createClient,
    });
    await remote.connect({ address: "pond.lan", token: TOKEN });

    const first = await remote.tags();
    expect(await remote.tags()).toEqual(first);
    expect(await remote.tags()).toEqual(first);
    expect(server.groupReads).toBe(1);

    expect(
      await remote.organize({ kind: "tag.rename", from: "coast", to: "shore" }),
    ).toEqual({ ok: true, affected: 2 });
    await remote.tags();
    expect(server.groupReads).toBe(2);

    /** Another server is read afresh. */
    await remote.connect({ address: "other.lan", token: TOKEN });
    await remote.tags();
    expect(server.groupReads).toBe(3);
  });
});

describe("linkToSave", () => {
  it("reads a bare link as https and refuses other schemes", () => {
    expect(linkToSave(" example.com/a ")).toBe("https://example.com/a");
    expect(linkToSave("http://example.com")).toBe("http://example.com/");
    expect(linkToSave("file:///etc/passwd")).toBeNull();
    expect(linkToSave("not a link")).toBeNull();
  });
});
