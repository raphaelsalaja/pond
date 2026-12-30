import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { LEGACY_WATCHED_FOLDER_ID } from "@pond/schema/db";
import type { WatchedFolder } from "@pond/schema/db";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAutoImport } from "./auto-import-runtime";
import { RemoteFolderError } from "./remote-folders/types";
import {
  addRemoteFolder,
  addWatchedFolder,
  removeWatchedFolder,
} from "./watched-folders";

let root = "";
let folders: ReadonlyArray<WatchedFolder> = [];
let imported: Array<string> = [];
let owners: Array<string> = [];
let album: { name: string; files: Array<string> } | RemoteFolderError = {
  name: "Screenshots",
  files: [],
};

let stuck = new Set<string>();
/** Whether the Library the watching was started for is still open. */
let open = true;
/** Set while the running code is inside the Library the watching was started for. */
const inside = new AsyncLocalStorage<true>();
let importedInside: Array<boolean> = [];

const autoImport = createAutoImport({
  libraryRoot: () => join(root, "library"),
  scope:
    () =>
    <T>(run: () => T): T =>
      inside.run(true, run),
  stillOpen: () => open,
  readFolders: async () => folders,
  async writeFolders(next) {
    folders = next;
  },
  async ingest({ path, folderId }) {
    const contents = await readFile(path, "utf8");
    imported.push(contents);
    importedInside.push(inside.getStore() === true);
    owners.push(`${contents}:${folderId}`);
    return { ok: true, id: `save-${imported.length}` };
  },
  async trash() {},
  async imported() {},
  /** A file named in `stuck` starts arriving and never ends, as on a connection that hangs. */
  remoteFetch: async (url) =>
    new Response(
      stuck.has(basename(url))
        ? new ReadableStream({ start() {} })
        : basename(url),
    ),
  remoteClient: () => ({
    async describe() {
      return { name: null };
    },
    async list() {
      if (album instanceof RemoteFolderError) throw album;
      return {
        name: album.name,
        items: album.files.map((contents) => ({
          id: contents,
          version: "1",
          name: `${contents}.txt`,
          download: async () => ({
            url: `https://files.example/${contents}`,
            hosts: /^files\.example$/,
          }),
        })),
      };
    },
  }),
});

const albumLink = {
  target: {
    kind: "icloud-album" as const,
    album: "0a1B2c3D4e5F6g7H8i9J0k1L2",
    legacy: false,
  },
  url: "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
};

async function folderWith(name: string, file: string, contents: string) {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, file), contents);
  return directory;
}

/** Lets the test move the watcher's clock, so a scan due in a second runs now. */
const WATCHER_CLOCK = ["Date", "setInterval", "clearInterval"] as const;

/**
 * Waits for what the watcher's scans bring about. The watcher scans once a second, so each
 * look moves its clock a second on and the next scan starts at once.
 */
function scanned<T>(check: () => T | Promise<T>, timeout: number): Promise<T> {
  return vi.waitFor(
    () => {
      vi.advanceTimersByTime(1000);
      return check();
    },
    { timeout, interval: 10 },
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pond-auto-import-test-"));
  await mkdir(join(root, "library"));
  folders = [];
  imported = [];
  owners = [];
  album = { name: "Screenshots", files: [] };
  stuck = new Set();
  open = true;
  importedInside = [];
});

afterEach(async () => {
  await autoImport.stop();
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

it("keeps every added folder and imports from each of them", async () => {
  const inspiration = await folderWith("Inspiration", "moodboard.txt", "mood");
  const screenshots = await folderWith("Screenshots", "shot.txt", "shot");
  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

  const first = await autoImport.edit((current) =>
    addWatchedFolder(current, inspiration),
  );
  const second = await autoImport.edit((current) =>
    addWatchedFolder(current, screenshots),
  );

  expect(folders.map((folder) => folder.path)).toEqual([
    inspiration,
    screenshots,
  ]);
  if (!first.ok || !second.ok) throw new Error("Folders were not added");
  expect(first.id).not.toBe(second.id);

  vi.setSystemTime(Date.now() + 5000);
  /** A file is logged after it imports, so wait for the log, not the import. */
  await scanned(
    async () =>
      expect(
        (await autoImport.status()).folders.map((folder) => [
          basename(folder.path),
          folder.history.map((entry) => entry.name),
        ]),
      ).toEqual([
        ["Inspiration", ["moodboard.txt"]],
        ["Screenshots", ["shot.txt"]],
      ]),
    5000,
  );
  expect(imported.toSorted()).toEqual(["mood", "shot"]);
  expect(owners.toSorted()).toEqual([`mood:${first.id}`, `shot:${second.id}`]);
});

it("imports a file found by a later scan into the Library the watching was started for", async () => {
  const inspiration = await folderWith("Inspiration", "moodboard.txt", "mood");
  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });
  await autoImport.edit((current) => addWatchedFolder(current, inspiration));

  vi.setSystemTime(Date.now() + 5000);
  await scanned(() => expect(imported).toEqual(["mood"]), 5000);

  /** The timer that ran this scan was called from outside any Library, as the system calls it. */
  expect(importedInside).toEqual([true]);
});

it("imports nothing more once its Library has closed", async () => {
  const inspiration = await folderWith("Inspiration", "moodboard.txt", "mood");
  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });
  await autoImport.edit((current) => addWatchedFolder(current, inspiration));
  vi.setSystemTime(Date.now() + 5000);
  await scanned(() => expect(imported).toEqual(["mood"]), 5000);

  open = false;
  await writeFile(join(inspiration, "late.txt"), "late");
  vi.setSystemTime(Date.now() + 5000);
  /** Forty scans come due, with time between them for one to read the folder. */
  let looks = 0;
  await scanned(() => {
    looks += 1;
    expect(looks).toBeGreaterThan(40);
  }, 5000);
  expect(imported).toEqual(["mood"]);

  /** The file was there to import all along. */
  open = true;
  await scanned(() => expect(imported).toEqual(["mood", "late"]), 5000);
});

it("adds nothing when the folder is already watched", async () => {
  const inspiration = await folderWith("Inspiration", "a.txt", "a");
  await autoImport.edit((current) => addWatchedFolder(current, inspiration));
  const again = await autoImport.edit((current) =>
    addWatchedFolder(current, `${inspiration}/`),
  );

  expect(again).toMatchObject({ ok: false, reason: "watched" });
  expect(folders).toHaveLength(1);
});

it("refuses a folder inside one already watched, so its files import once", async () => {
  const desktop = await folderWith("Desktop", "note.txt", "note");
  const screenshots = await folderWith(
    join("Desktop", "Screenshots"),
    "shot.txt",
    "shot",
  );
  vi.useFakeTimers({ toFake: ["Date"] });

  await autoImport.edit((current) => addWatchedFolder(current, desktop));
  const nested = await autoImport.edit((current) =>
    addWatchedFolder(current, screenshots),
  );

  expect(nested).toMatchObject({ ok: false, reason: "inside" });
  expect(folders.map((folder) => folder.path)).toEqual([desktop]);
});

it("lets the outer of two nested folders saved earlier scan their files", async () => {
  const desktop = await folderWith("Desktop", "note.txt", "note");
  const screenshots = await folderWith(
    join("Desktop", "Screenshots"),
    "shot.txt",
    "shot",
  );
  folders = [
    {
      id: "folder-screenshots",
      path: screenshots,
      enabled: true,
      mode: "copy",
      label: null,
    },
    {
      id: "folder-desktop",
      path: desktop,
      enabled: true,
      mode: "copy",
      label: null,
    },
  ];
  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

  await autoImport.start();
  vi.setSystemTime(Date.now() + 5000);
  const history = async () =>
    Object.fromEntries(
      (await autoImport.status()).folders.map((folder) => [
        folder.id,
        folder.history.map((entry) => entry.name).toSorted(),
      ]),
    );
  await scanned(
    async () =>
      expect((await history())["folder-desktop"]).toEqual([
        "note.txt",
        "shot.txt",
      ]),
    5000,
  );

  expect((await history())["folder-screenshots"]).toEqual([]);
  expect(imported.toSorted()).toEqual(["note", "shot"]);
});

it("stops watching one folder and keeps the other", async () => {
  const inspiration = await folderWith("Inspiration", "a.txt", "a");
  const screenshots = await folderWith("Screenshots", "b.txt", "b");
  const first = await autoImport.edit((current) =>
    addWatchedFolder(current, inspiration),
  );
  await autoImport.edit((current) => addWatchedFolder(current, screenshots));
  if (!first.ok) throw new Error("Folder was not added");

  await autoImport.edit((current) => removeWatchedFolder(current, first.id));

  expect(folders.map((folder) => folder.path)).toEqual([screenshots]);
});

it("gives a migrated folder the history logged before folders had ids", async () => {
  folders = [
    {
      id: LEGACY_WATCHED_FOLDER_ID,
      path: join(root, "Inspiration"),
      enabled: false,
      mode: "move",
      label: null,
    },
    {
      id: "folder-new",
      path: join(root, "Screenshots"),
      enabled: false,
      mode: "copy",
      label: null,
    },
  ];
  await writeFile(
    join(root, "library", "auto-import-log.json"),
    JSON.stringify({
      entries: [
        {
          at: 2,
          name: "new.png",
          mode: "copy",
          ok: true,
          folderId: "folder-new",
        },
        { at: 1, name: "old.png", mode: "move", ok: true, id: "save-1" },
      ],
    }),
  );

  const status = await autoImport.status();

  expect(
    status.folders.map((folder) => [
      folder.id,
      folder.history.map((entry) => entry.name),
    ]),
  ).toEqual([
    [LEGACY_WATCHED_FOLDER_ID, ["old.png"]],
    ["folder-new", ["new.png"]],
  ]);
});

it("watches once when started twice at the same moment", async () => {
  const directory = await folderWith("Twice", "a.txt", "a");
  folders = [
    {
      id: "twice",
      path: directory,
      label: null,
      mode: "copy",
      enabled: true,
    },
  ];
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await Promise.all([autoImport.start(), autoImport.start()]);
  /** Each watcher scans on its own timer, and both would import the same file. */
  expect(vi.getTimerCount()).toBe(1);
  await autoImport.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it("imports an album added from a link beside a folder on disk", async () => {
  const inspiration = await folderWith("Inspiration", "moodboard.txt", "mood");
  album = { name: "Phone", files: ["shot-1", "shot-2"] };
  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

  await autoImport.edit((current) => addWatchedFolder(current, inspiration));
  const added = await autoImport.edit((current) =>
    addRemoteFolder(current, albumLink, null),
  );
  if (!added.ok) throw new Error("Album was not added");

  vi.setSystemTime(Date.now() + 5000);
  await scanned(async () => {
    const status = await autoImport.status();
    expect(
      status.folders.map((folder) =>
        folder.history.map((entry) => entry.name).toSorted(),
      ),
    ).toEqual([["moodboard.txt"], ["shot-1.txt", "shot-2.txt"]]);
    expect(status.folders[1]?.remote?.name).toBe("Phone");
  }, 8000);
  expect(imported.toSorted()).toEqual(["mood", "shot-1", "shot-2"]);
  expect(owners).toContain(`shot-1:${added.id}`);
  const [, remote] = (await autoImport.status()).folders;
  expect(remote?.checkedAt).toBeTypeOf("number");
  expect(remote?.problem).toBeUndefined();
});

it("reports why an album can't be read", async () => {
  album = new RemoteFolderError("not-public");

  await autoImport.edit((current) => addRemoteFolder(current, albumLink, null));

  await vi.waitFor(async () =>
    expect((await autoImport.status()).folders[0]?.problem).toBe("not-public"),
  );
  expect(imported).toEqual([]);
});

it("keeps importing from disk, and stops at once, while an album's file hangs", async () => {
  const inspiration = await folderWith("Inspiration", "moodboard.txt", "mood");
  album = { name: "Phone", files: ["video"] };
  stuck.add("video");

  vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

  await autoImport.edit((current) => addRemoteFolder(current, albumLink, null));
  await autoImport.edit((current) => addWatchedFolder(current, inspiration));

  await scanned(() => expect(imported).toEqual(["mood"]), 8000);

  /** Stopping ends the download rather than waiting for it, or this test would never finish. */
  await autoImport.stop();
  expect(imported).toEqual(["mood"]);
});
