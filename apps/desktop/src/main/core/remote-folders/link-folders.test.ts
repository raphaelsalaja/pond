import type { WatchedFolder } from "@pond/schema/db";
import { beforeEach, expect, it } from "vitest";
import { addWatchedFolder } from "../watched-folders";
import { createLinkFolders } from "./link-folders";
import type { LinkFoldersPort } from "./link-folders";
import { RemoteFolderError } from "./types";

const ALBUM =
  "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2";
const DRIVE =
  "https://drive.google.com/drive/folders/1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234";
const OTHER_DRIVE =
  "https://drive.google.com/drive/folders/1ZzZ_dEf-GhIjKlMnOpQrStUvWxYz09876";

type SignIn = Awaited<ReturnType<LinkFoldersPort["auth"]["signIn"]>>;

let folders: ReadonlyArray<WatchedFolder> = [];
let available = true;
let signedIn = false;
/** What Google's page ends with. While null, the person hasn't answered it. */
let consent: SignIn | null = null;
let answered: Array<(result: SignIn) => void> = [];
/** Resolves when a sign-in starts waiting for the person. */
let asked = Promise.withResolvers<void>();
let signIns = 0;
let signOuts = 0;
let signOutFails = false;
let restarts = 0;
let forgotten: Array<string> = [];
let warnings: Array<string> = [];
let described: RemoteFolderError | string | null = "Screenshots";

function links() {
  return createLinkFolders({
    auth: {
      available: () => available,
      signedIn: async () => signedIn,
      signIn() {
        signIns += 1;
        if (consent) {
          signedIn = consent.ok;
          return Promise.resolve(consent);
        }
        return new Promise((resolve) => {
          answered.push(resolve);
          asked.resolve();
        });
      },
      cancelSignIn() {
        for (const answer of answered) {
          answer({ ok: false, reason: "cancelled" });
        }
        answered = [];
      },
      async signOut() {
        signOuts += 1;
        if (signOutFails) throw new Error("The keychain is locked.");
        signedIn = false;
      },
    },
    client: () => ({
      async describe() {
        if (described instanceof RemoteFolderError) throw described;
        return { name: described };
      },
      async list() {
        return { name: null, items: [] };
      },
    }),
    readFolders: async () => folders,
    async edit(change) {
      const next = change(folders);
      folders = next.folders;
      return next.result;
    },
    async forgetGivenUp(key) {
      forgotten.push(key);
    },
    async restart() {
      restarts += 1;
    },
    warn(message) {
      warnings.push(message);
    },
  });
}

beforeEach(() => {
  folders = [];
  available = true;
  signedIn = false;
  consent = { ok: true };
  answered = [];
  asked = Promise.withResolvers<void>();
  signIns = 0;
  signOuts = 0;
  signOutFails = false;
  restarts = 0;
  forgotten = [];
  warnings = [];
  described = "Screenshots";
});

it("adds an album under the name it has", async () => {
  const added = await links().add(ALBUM);

  expect(added).toMatchObject({ ok: true, path: ALBUM });
  expect(folders.map((folder) => folder.remote)).toEqual([
    {
      kind: "icloud-album",
      album: "0a1B2c3D4e5F6g7H8i9J0k1L2",
      legacy: false,
      name: "Screenshots",
    },
  ]);
  expect(signIns).toBe(0);
  /** Adding an album again asks for the files Pond gave up on. */
  expect(forgotten).toEqual(["icloud-album:0a1B2c3D4e5F6g7H8i9J0k1L2"]);
});

it("refuses a link it can't use, one already watched, and one that can't be read", async () => {
  const linked = links();

  expect(await linked.add("https://example.com/album")).toEqual({
    ok: false,
    reason: "invalid",
  });

  await linked.add(ALBUM);
  expect(await linked.add(ALBUM)).toEqual({ ok: false, reason: "watched" });

  described = new RemoteFolderError("not-public");
  signedIn = true;
  expect(await linked.add(DRIVE)).toEqual({ ok: false, reason: "not-public" });
  expect(folders).toHaveLength(1);
});

it("signs in to Google before adding a Drive folder, once", async () => {
  const linked = links();

  expect(await linked.add(DRIVE)).toMatchObject({ ok: true });
  expect(await linked.add(OTHER_DRIVE)).toMatchObject({ ok: true });

  expect(signIns).toBe(1);
  expect(folders).toHaveLength(2);
});

it("adds no Drive folder when this build can't sign in or the sign-in is refused", async () => {
  available = false;
  expect(await links().add(DRIVE)).toEqual({
    ok: false,
    reason: "unavailable",
  });

  available = true;
  consent = { ok: false, reason: "cancelled" };
  expect(await links().add(DRIVE)).toEqual({ ok: false, reason: "sign-in" });
  expect(folders).toEqual([]);
});

it("adds nothing once the dialog was closed, even when Google answers later", async () => {
  consent = null;
  const linked = links();

  const waiting = linked.add(DRIVE);
  await asked.promise;
  linked.cancelAdd();

  expect(await waiting).toEqual({ ok: false, reason: "sign-in" });
  expect(folders).toEqual([]);
});

it("adds nothing when the dialog closes while the link is being read", async () => {
  const reading = Promise.withResolvers<void>();
  const linked = createLinkFolders({
    ...portOf(),
    client: () => ({
      async describe() {
        await reading.promise;
        return { name: "Screenshots" };
      },
      async list() {
        return { name: null, items: [] };
      },
    }),
  });

  const waiting = linked.add(ALBUM);
  linked.cancelAdd();
  reading.resolve();

  expect(await waiting).toEqual({ ok: false, reason: "cancelled" });
  expect(folders).toEqual([]);
});

/** The port `links()` builds, for a test that swaps one part of it. */
function portOf(): LinkFoldersPort {
  return {
    auth: {
      available: () => available,
      signedIn: async () => signedIn,
      signIn: async () => ({ ok: true }),
      cancelSignIn() {},
      async signOut() {},
    },
    client: () => ({
      describe: async () => ({ name: null }),
      list: async () => ({ name: null, items: [] }),
    }),
    readFolders: async () => folders,
    async edit(change) {
      const next = change(folders);
      folders = next.folders;
      return next.result;
    },
    async forgetGivenUp() {},
    async restart() {},
    warn() {},
  };
}

it("starts watching over after signing in again", async () => {
  expect(await links().signIn()).toEqual({ ok: true });
  expect(restarts).toBe(1);

  consent = { ok: false, reason: "cancelled" };
  expect(await links().signIn()).toEqual({ ok: false, reason: "sign-in" });
  consent = { ok: false, reason: "unavailable" };
  expect(await links().signIn()).toEqual({ ok: false, reason: "unavailable" });
  expect(restarts).toBe(1);
});

it("leaves Google alone when a folder that isn't on Drive is removed", async () => {
  const linked = links();
  const local = addWatchedFolder(folders, "/tmp/pond-link-folders-test");
  folders = local.folders;
  const album = await linked.add(ALBUM);
  if (!local.result.ok || !album.ok) throw new Error("Folders were not added");

  expect(await linked.remove(local.result.id)).toEqual({ ok: true });
  expect(await linked.remove(album.id)).toEqual({ ok: true });
  expect(await linked.remove("no-such-folder")).toEqual({
    ok: false,
    reason: "missing",
  });

  expect(signOuts).toBe(0);
});

it("signs out of Google with the last Drive folder, not before", async () => {
  const linked = links();
  const first = await linked.add(DRIVE);
  const second = await linked.add(OTHER_DRIVE);
  if (!first.ok || !second.ok) throw new Error("Folders were not added");

  await linked.remove(first.id);
  expect(signOuts).toBe(0);

  await linked.remove(second.id);
  expect(signOuts).toBe(1);
});

it("still removes the folder when signing out fails", async () => {
  const linked = links();
  const added = await linked.add(DRIVE);
  if (!added.ok) throw new Error("Folder was not added");
  signOutFails = true;

  expect(await linked.remove(added.id)).toEqual({ ok: true });
  expect(folders).toEqual([]);
  expect(warnings).toEqual(["[pond auto-import] Google sign-out failed"]);
});
