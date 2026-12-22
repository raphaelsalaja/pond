import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import type { JsonObject } from "@pond/schema/json";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryKeys } from "./crypto";
import { seal } from "./crypto";
import type { SyncEngine, SyncEngineOptions, SyncProgress } from "./engine";
import { BrokenLogError, createSyncEngine, MassDeleteError } from "./engine";
import type { LocalFiles } from "./files";
import { createNodeFiles, LibraryFolderMissingError } from "./files";
import { createRemoteLibrary, openRemoteLibrary } from "./library";
import type { Batch, Entry, Head } from "./protocol";
import { remoteKeys } from "./protocol";
import type { MemoryRemote } from "./remote";
import { createMemoryRemote } from "./remote";
import type { StateStore } from "./state";
import { createMemoryStateStore } from "./state";

const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };
const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

interface Device {
  root: string;
  state: StateStore;
  engine: SyncEngine;
  write(path: string, content: string | Uint8Array): Promise<void>;
  read(path: string): Promise<string | null>;
  list(): Promise<Array<string>>;
}

function device(
  name: string,
  remote: MemoryRemote,
  keys: LibraryKeys,
  state: StateStore = createMemoryStateStore(),
  root: string = mkdtempSync(join(tmpdir(), `pond-sync-${name}-`)),
  snapshotEvery = 256,
  extra: Partial<SyncEngineOptions> & {
    wrap?: (files: LocalFiles) => LocalFiles;
    include?: (path: string) => boolean;
  } = {},
): Device {
  roots.push(root);
  const { wrap, include, ...overrides } = extra;
  const files = createNodeFiles(root, include ? { include } : {});
  const engine = createSyncEngine({
    remote,
    files: wrap ? wrap(files) : files,
    state,
    keys,
    deviceName: name,
    chunkBytes: 16 * 1024,
    snapshotEvery,
    discoverEvery: 1,
    ...overrides,
  });
  return {
    root,
    state,
    engine,
    async write(path, content) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    },
    async read(path) {
      return readFile(join(root, path), "utf8").catch(() => null);
    },
    async list() {
      const found = await readdir(root, {
        recursive: true,
        withFileTypes: true,
      });
      return found
        .flatMap((item) => {
          if (!item.isFile()) return [];
          const path = relative(root, join(item.parentPath, item.name))
            .split(sep)
            .join("/");
          return path.startsWith(".") ? [] : [path];
        })
        .sort();
    },
  };
}

async function pair() {
  const remote = createMemoryRemote();
  const created = await createRemoteLibrary(
    remote,
    "library-1",
    "secret",
    FAST_KDF,
  );
  const opened = await openRemoteLibrary(remote, "secret");
  return {
    remote,
    keys: created.keys,
    a: device("Studio", remote, created.keys),
    b: device("Laptop", remote, opened.keys),
  };
}

const info = (fields: JsonObject) =>
  `${JSON.stringify({ schema: 4, ...fields }, null, 2)}\n`;

const catalog = (name: string) =>
  JSON.stringify({ tags: [{ id: "t1", name }], groups: [], members: [] });

const variants = (...tags: Array<[string, string]>) =>
  JSON.stringify({
    tags: tags.map(([id, name]) => ({ id, name })),
    groups: [],
    members: [],
  });

function intruderEntry(path: string): Entry {
  return {
    path,
    version: { device: "intruder", counter: 1 },
    basedOn: [],
    deleted: false,
    size: 4,
    mtimeMs: 1,
    sha256: "",
    chunks: [],
    inline: Buffer.from("evil").toString("base64"),
  };
}

async function putSealed(
  remote: MemoryRemote,
  keys: LibraryKeys,
  key: string,
  value: Batch | Head,
): Promise<string> {
  const body = new Uint8Array(Buffer.from(JSON.stringify(value)));
  const box = seal(keys.logSealKey, body, key);
  await remote.put(key, box);
  return createHash("sha256").update(box).digest("hex");
}

/** Whether this machine's temp folder ignores case, as APFS and NTFS do by default. */
function ignoresCase(): boolean {
  const root = mkdtempSync(join(tmpdir(), "pond-sync-Case-"));
  roots.push(root);
  return existsSync(root.replace("Case", "case"));
}

/** Syncs until an edit `b` held back has reached both devices. */
async function settle(a: Device, b: Device) {
  for (const mac of [b, b, a, b]) await mac.engine.sync();
}

describe("sync engine", () => {
  it("brings a new Save from one Library to the other, chunks and all", async () => {
    const { a, b } = await pair();
    const image = randomBytes(40 * 1024);
    await a.write("items/abc.info/info.json", info({ title: "Night" }));
    await a.write("items/abc.info/image.png", image);

    expect((await a.engine.sync()).sent).toBe(2);
    expect((await b.engine.sync()).received).toBe(2);

    expect(await b.read("items/abc.info/info.json")).toBe(
      info({ title: "Night" }),
    );
    expect(await readFile(join(b.root, "items/abc.info/image.png"))).toEqual(
      image,
    );
  });

  it("does nothing when nothing changed", async () => {
    const { remote, a, b } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.engine.sync();
    await b.engine.sync();
    const puts = remote.counts.put;
    expect(await a.engine.sync()).toMatchObject({ sent: 0, received: 0 });
    expect(await b.engine.sync()).toMatchObject({ sent: 0, received: 0 });
    expect(remote.counts.put).toBe(puts);
  });

  it("uploads a file that appears twice only once", async () => {
    const { remote, a } = await pair();
    const puts = vi.spyOn(remote, "put");
    const image = randomBytes(40 * 1024);
    for (const name of ["one", "two", "three", "four", "five", "six"])
      await a.write(`items/${name}.info/image.png`, image);
    await a.engine.sync();
    const chunkPuts = [...remote.objects.keys()].filter((key) =>
      key.includes("/objects/"),
    );
    expect(chunkPuts).toHaveLength(3);
    /** Both files are read at once, and still each chunk is sent only once. */
    const sent = puts.mock.calls
      .map(([key]) => key)
      .filter((key) => key.includes("/objects/"));
    expect(sent).toHaveLength(3);
  });

  it("merges info.json edited on both devices", async () => {
    const { a, b } = await pair();
    await a.write(
      "items/abc.info/info.json",
      info({ rating: 0, favorite: false }),
    );
    await a.engine.sync();
    await b.engine.sync();

    await a.write(
      "items/abc.info/info.json",
      info({ rating: 5, favorite: false }),
    );
    await b.write(
      "items/abc.info/info.json",
      info({ rating: 0, favorite: true }),
    );
    await a.engine.sync();
    expect((await b.engine.sync()).merged).toBe(1);
    expect((await a.engine.sync()).merged).toBe(1);

    const merged = { schema: 4, rating: 5, favorite: true };
    expect(
      JSON.parse((await a.read("items/abc.info/info.json")) ?? ""),
    ).toEqual(merged);
    expect(await b.read("items/abc.info/info.json")).toBe(
      await a.read("items/abc.info/info.json"),
    );

    expect(await a.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
    expect(await b.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
  });

  it.each(["items", "trash"])(
    "keeps independent additions to the same Save in %s on a fresh download",
    async (folder) => {
      const { a, b, remote, keys } = await pair();
      const path = `${folder}/abc.info/info.json`;
      await a.write(path, info({ tags: ["sea"] }));
      await a.engine.sync();
      await b.engine.sync();

      await a.write(path, info({ tags: ["sea", "red"] }));
      await b.write(path, info({ tags: ["sea", "blue"] }));
      await a.engine.sync();
      await b.engine.sync();
      await a.engine.sync();

      const fresh = device("Fresh", remote, keys);
      await fresh.engine.sync();
      const downloaded = await fresh.read(path);
      expect(downloaded).toBe(await a.read(path));
      expect(downloaded).toBe(await b.read(path));
      const save = JSON.parse(downloaded ?? "");
      expect(save.tags).toHaveLength(3);
      expect(save.tags).toEqual(expect.arrayContaining(["sea", "red", "blue"]));
    },
  );

  it("keeps both Macs' offline tag additions on a Save without undoing removals", async () => {
    const { a, b } = await pair();
    const path = "items/abc.info/info.json";
    await a.write(path, info({ tags: ["sea", "remove"] }));
    await a.engine.sync();
    await b.engine.sync();

    await a.write(path, info({ tags: ["sea", "red"], title: "Tide" }));
    await b.write(path, info({ tags: ["sea", "remove", "blue"], rating: 4 }));
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();

    const first = await a.read(path);
    expect(await b.read(path)).toBe(first);
    const merged = JSON.parse(first ?? "");
    expect(merged).toMatchObject({ title: "Tide", rating: 4 });
    expect(merged.tags).toHaveLength(3);
    expect(merged.tags).toEqual(expect.arrayContaining(["sea", "red", "blue"]));

    await a.write(
      path,
      info({ tags: ["sea", "red", "studio"], title: "Tide", rating: 4 }),
    );
    await b.write(
      path,
      info({ tags: ["sea", "blue", "laptop"], title: "Tide", rating: 4 }),
    );
    await b.engine.sync();
    await a.engine.sync();
    await b.engine.sync();

    const second = await a.read(path);
    expect(await b.read(path)).toBe(second);
    const next = JSON.parse(second ?? "");
    expect(next.tags).toHaveLength(3);
    expect(next.tags).toEqual(
      expect.arrayContaining(["sea", "studio", "laptop"]),
    );
    expect(await a.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
    expect(await b.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
  });

  it("syncs a tag removal that restores one Mac's pre-merge Save", async () => {
    const { a, b } = await pair();
    const path = "items/abc.info/info.json";
    await a.write(path, info({ tags: [] }));
    await a.engine.sync();
    await b.engine.sync();

    const red = info({ tags: ["red"] });
    await a.write(path, red);
    await b.write(path, info({ tags: ["blue"] }));
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    const merged = await a.read(path);
    expect(await b.read(path)).toBe(merged);
    expect(JSON.parse(merged ?? "").tags).toEqual(
      expect.arrayContaining(["red", "blue"]),
    );

    await a.write(path, red);
    expect((await a.engine.sync()).sent).toBe(1);
    await b.engine.sync();
    expect(await b.read(path)).toBe(red);
  });

  it("sends a removal even when another device independently wrote the same tags", async () => {
    const { a, b } = await pair();
    const path = "items/abc.info/info.json";
    const blue = info({ tags: ["blue"] });
    await a.write(path, info({ tags: [] }));
    await a.engine.sync();
    await b.engine.sync();

    await a.write(path, info({ tags: ["red", "blue"] }));
    await b.write(path, blue);
    await a.engine.sync();
    await b.engine.sync();

    await a.write(path, blue);
    await a.engine.sync();
    await b.engine.sync();
    expect(await a.read(path)).toBe(blue);
    expect(await b.read(path)).toBe(blue);
  });

  describe("tag renames during sync", () => {
    const path = "items/abc.info/info.json";
    async function sharedSave() {
      const devices = await pair();
      const { a, b } = devices;
      await a.write("tags.json", catalog("sea"));
      await a.write(path, info({ tags: ["sea"] }));
      await a.engine.sync();
      await b.engine.sync();
      return devices;
    }

    it.each(["ocean", "coast"])(
      "keeps just the catalog's winning name %s after competing renames",
      async (winner) => {
        const { a, b, remote, keys } = await sharedSave();
        for (const [mac, name] of [
          [a, "ocean"],
          [b, "coast"],
        ] as const) {
          await mac.write("tags.json", catalog(name));
          await mac.write(
            path,
            info({ tags: [name, name === "ocean" ? "red" : "blue"] }),
          );
          const newer = name === winner;
          await utimes(join(mac.root, "tags.json"), 10, newer ? 30 : 20);
          await utimes(join(mac.root, path), 10, newer ? 20 : 30);
          await mac.engine.sync();
        }
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(JSON.parse((await mac.read("tags.json")) ?? "").tags).toEqual([
            { id: "t1", name: winner },
          ]);
          const tags = JSON.parse((await mac.read(path)) ?? "").tags;
          expect(tags).toHaveLength(3);
          expect(tags).toEqual(expect.arrayContaining([winner, "red", "blue"]));
        }
      },
    );

    it.each([
      { action: "untags", other: [], expected: [] },
      {
        action: "adds a tag",
        other: ["sea", "blue"],
        expected: ["ocean", "blue"],
      },
      { action: "replaces the tag", other: ["blue"], expected: ["blue"] },
    ])(
      "respects both edits when another device $action after a rename",
      async ({ other, expected }) => {
        const { a, b, remote, keys } = await sharedSave();
        await a.write("tags.json", catalog("ocean"));
        await a.write(path, info({ tags: ["ocean"] }));
        await a.engine.sync();
        await a.write(path, info({ tags: ["ocean"], title: "Waves" }));
        await a.engine.sync();
        await b.write(path, info({ tags: other }));
        await b.engine.sync();
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          const save = JSON.parse((await mac.read(path)) ?? "");
          expect(save.title).toBe("Waves");
          expect(save.tags).toHaveLength(expected.length);
          expect(save.tags).toEqual(expect.arrayContaining(expected));
          expect(await mac.read("tags.json")).toBe(catalog("ocean"));
        }
      },
    );

    it.each([
      {
        change: "untags the Save",
        untag: true,
        expected: [],
        tag: { id: "t1", name: "ocean" },
      },
      {
        change: "stars the tag",
        untag: false,
        expected: ["coast"],
        tag: { id: "t1", name: "coast", starred: true },
      },
      {
        change: "stars the tag after a catalog edit won over a deletion",
        deletedCatalog: true,
        untag: false,
        expected: ["coast"],
        tag: { id: "t1", name: "coast", starred: true },
      },
    ])(
      "honors the rename order when a device later $change",
      async ({ untag, expected, tag, deletedCatalog }) => {
        const { a, b, remote, keys } = await sharedSave();
        if (deletedCatalog) {
          await rm(join(b.root, "tags.json"));
          await a.write(
            "tags.json",
            JSON.stringify({
              tags: [{ id: "t1", name: "sea", description: "Open water" }],
              groups: [],
              members: [],
            }),
          );
          await a.engine.sync();
          await b.engine.sync();
          await a.engine.sync();
        }
        await a.write("tags.json", catalog("ocean"));
        await utimes(join(a.root, "tags.json"), 10, untag ? 30 : 10);
        await a.write(path, info({ tags: ["ocean"] }));
        await a.engine.sync();
        if (untag) {
          await a.write(path, info({ tags: [] }));
        } else {
          await a.write(
            "tags.json",
            JSON.stringify({
              tags: [{ id: "t1", name: "ocean", starred: true }],
              groups: [],
              members: [],
            }),
          );
          await utimes(join(a.root, "tags.json"), 10, 30);
        }
        await a.engine.sync();
        await b.write("tags.json", catalog("coast"));
        await utimes(join(b.root, "tags.json"), 10, 20);
        await b.write(path, info({ tags: ["coast"] }));
        await b.engine.sync();
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual(
            expected,
          );
          expect(JSON.parse((await mac.read("tags.json")) ?? "").tags).toEqual([
            tag,
          ]);
        }
      },
    );

    it.each(["catalog", "Save"])(
      "keeps an untag when the %s syncs before the other half of a rename",
      async (first) => {
        const { a, b, remote, keys } = await sharedSave();
        const files = [
          ["tags.json", catalog("ocean")],
          [path, info({ tags: ["ocean"] })],
        ] as const;
        await b.write(path, info({ tags: [] }));
        for (const [file, body] of first === "catalog"
          ? files
          : [...files].reverse()) {
          await a.write(file, body);
          await a.engine.sync();
          await b.engine.sync();
        }
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual([]);
          expect(await mac.read("tags.json")).toBe(catalog("ocean"));
        }
      },
    );

    it("preserves a distinct tag that claimed the other device's proposed name", async () => {
      const { a, b } = await sharedSave();
      await a.write("tags.json", catalog("ocean"));
      await utimes(join(a.root, "tags.json"), 10, 10);
      await a.write(path, info({ tags: ["ocean"] }));
      await a.engine.sync();
      const tags = [
        { id: "t1", name: "ocean" },
        { id: "t2", name: "coast" },
      ];
      await a.write(
        "tags.json",
        JSON.stringify({ tags, groups: [], members: [] }),
      );
      await utimes(join(a.root, "tags.json"), 10, 30);
      await a.engine.sync();
      await b.write("tags.json", catalog("coast"));
      await utimes(join(b.root, "tags.json"), 10, 20);
      await b.write(path, info({ tags: ["coast"] }));
      await b.engine.sync();
      await a.engine.sync();
      for (const mac of [a, b]) {
        expect(JSON.parse((await mac.read("tags.json")) ?? "").tags).toEqual(
          tags,
        );
        expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual([
          "ocean",
        ]);
      }
    });

    it("recovers a rename from before the latest catalog snapshot", async () => {
      const { a, b, remote, keys } = await sharedSave();
      const snapshotting = device("Studio", remote, keys, a.state, a.root, 1);
      await a.write("tags.json", catalog("ocean"));
      await a.write(path, info({ tags: ["ocean"] }));
      await snapshotting.engine.sync();
      await a.write(
        "tags.json",
        JSON.stringify({
          tags: [{ id: "t1", name: "ocean", description: "x".repeat(9000) }],
          groups: [],
          members: [],
        }),
      );
      await snapshotting.engine.sync();
      await b.write(path, info({ tags: [] }));
      await b.engine.sync();
      const fresh = device("Fresh", remote, keys);
      await fresh.engine.sync();
      expect(JSON.parse((await fresh.read(path)) ?? "").tags).toEqual([]);
      expect(await fresh.read(path)).toBe(await b.read(path));
      expect(await fresh.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
    });

    it.each(["delete", "reuse"])(
      "keeps a settled removal after a later catalog %s",
      async (action) => {
        const { a, b, remote, keys } = await sharedSave();
        await a.write("tags.json", catalog("ocean"));
        await a.write(path, info({ tags: ["ocean"] }));
        await b.write(path, info({ tags: [] }));
        await a.engine.sync();
        await b.engine.sync();
        await a.engine.sync();
        expect(JSON.parse((await a.read(path)) ?? "").tags).toEqual([]);

        const tags =
          action === "delete"
            ? []
            : [
                { id: "t1", name: "ocean" },
                { id: "t2", name: "sea" },
              ];
        await a.write(
          "tags.json",
          JSON.stringify({ tags, groups: [], members: [] }),
        );
        await a.engine.sync();
        await b.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual([]);
        }
      },
    );

    it("treats a newly assigned tag under a reused name as a distinct ID", async () => {
      const { a, b } = await sharedSave();
      await a.write("tags.json", catalog("ocean"));
      await a.write(path, info({ tags: ["ocean"] }));
      await a.engine.sync();
      const next = "items/new.info/info.json";
      await a.write(
        "tags.json",
        JSON.stringify({
          tags: [
            { id: "t1", name: "ocean" },
            { id: "t2", name: "sea" },
          ],
          groups: [],
          members: [],
        }),
      );
      await a.write(next, info({ tags: ["sea"] }));
      await a.engine.sync();
      await b.engine.sync();
      await a.write(next, info({ tags: ["ocean"] }));
      await b.write(next, info({ tags: [] }));
      await a.engine.sync();
      await b.engine.sync();
      expect(JSON.parse((await b.read(next)) ?? "").tags).toEqual(["ocean"]);
    });

    it.each([
      "rename first",
      "assignment first",
      "reuse",
      "add both",
      "same text",
    ])(
      "keeps the identity of a new assignment across a rename (%s)",
      async (order) => {
        const { a, b, remote, keys } = await pair();
        await a.write("tags.json", catalog("sea"));
        await a.write(path, info({ tags: [] }));
        await a.engine.sync();
        await b.engine.sync();

        await b.write(path, info({ tags: ["sea"] }));
        if (order === "assignment first") await b.engine.sync();
        await a.write("tags.json", catalog("ocean"));
        if (order === "add both") await a.write(path, info({ tags: ["blue"] }));
        await a.engine.sync();

        if (order === "reuse" || order === "same text") {
          await a.write(
            "tags.json",
            JSON.stringify({
              tags: [
                { id: "t1", name: "ocean" },
                { id: "t2", name: "sea" },
              ],
              groups: [],
              members: [],
            }),
          );
          if (order === "same text")
            await a.write(path, info({ tags: ["sea"] }));
          await a.engine.sync();
        }
        await b.engine.sync();
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        const expected = ["ocean"];
        if (order === "same text") expected.push("sea");
        if (order === "add both") expected.push("blue");
        for (const mac of [a, b, fresh]) {
          const tags = JSON.parse((await mac.read(path)) ?? "").tags;
          expect(tags).toHaveLength(expected.length);
          expect(tags).toEqual(expect.arrayContaining(expected));
          expect(await mac.engine.sync()).toMatchObject({ sent: 0, merged: 0 });
        }
      },
    );

    it("resolves a new assignment when its first catalog arrives later", async () => {
      const { a, b, remote, keys } = await pair();
      await a.write("tags.json", catalog("sea"));
      await a.engine.sync();
      await b.engine.sync();
      await a.write("tags.json", catalog("ocean"));
      await a.engine.sync();
      await b.write(path, info({ tags: ["sea"] }));
      await b.engine.sync();
      const fresh = device("Fresh", remote, keys);
      const head = remoteKeys.head(a.engine.device);
      const original = await remote.get(head);
      if (!original) throw new Error("Missing catalog writer");
      remote.objects.delete(head);
      await fresh.engine.sync();
      expect(await fresh.read(path)).toBe(info({ tags: ["sea"] }));
      await remote.put(head, original);
      await fresh.engine.sync();
      expect(await fresh.read(path)).toBe(info({ tags: ["ocean"] }));
    });

    it.each([
      { initial: "sea", expected: "Sea" },
      { initial: "Sea", expected: "sea" },
    ])(
      "restores the right spelling from a snapshot (initial $initial, expected $expected)",
      async ({ initial, expected }) => {
        const { a, b, remote, keys } = await pair();
        await a.write("tags.json", catalog(initial));
        await a.write(path, info({ tags: [] }));
        await a.engine.sync();
        await b.engine.sync();
        await b.write(path, info({ tags: ["sea"] }));
        if (initial !== "Sea") await a.write("tags.json", catalog("Sea"));
        await a.engine.sync();
        await b.engine.sync();
        await a.engine.sync();
        const snapshotting = device("Studio", remote, keys, a.state, a.root, 1);
        await a.write(
          "tags.json",
          JSON.stringify({
            tags: [{ id: "t1", name: "Sea", starred: true }],
            groups: [],
            members: [],
          }),
        );
        await snapshotting.engine.sync();
        await b.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual([
            expected,
          ]);
        }
      },
    );

    describe("in a Library with case variants", () => {
      const before = variants(
        ["t1", "Motion"],
        ["t2", "motion"],
        ["t3", "sea"],
      );
      const after = variants(
        ["t1", "Motion"],
        ["t2", "motion"],
        ["t3", "ocean"],
      );
      const other = "items/def.info/info.json";

      async function variantSaves() {
        const devices = await pair();
        const { a, b } = devices;
        await a.write("tags.json", before);
        await a.write(path, info({ tags: ["Motion", "motion", "sea"] }));
        await a.write(other, info({ tags: ["motion"] }));
        await a.engine.sync();
        await b.engine.sync();
        return devices;
      }

      it.each(["rename first", "assignment first"])(
        "keeps a rename on one device and a new assignment on another (%s)",
        async (order) => {
          const { a, b, remote, keys } = await variantSaves();
          await b.write(other, info({ tags: ["motion", "sea"] }));
          if (order === "assignment first") await b.engine.sync();
          await a.write("tags.json", after);
          await a.write(path, info({ tags: ["Motion", "motion", "ocean"] }));
          await a.engine.sync();
          await b.engine.sync();
          await a.engine.sync();
          const fresh = device("Fresh", remote, keys);
          await fresh.engine.sync();
          for (const mac of [a, b, fresh]) {
            expect(await mac.read("tags.json")).toBe(after);
            expect(JSON.parse((await mac.read(path)) ?? "").tags).toEqual([
              "Motion",
              "motion",
              "ocean",
            ]);
            expect(JSON.parse((await mac.read(other)) ?? "").tags).toEqual([
              "motion",
              "ocean",
            ]);
            expect(await mac.engine.sync()).toMatchObject({
              sent: 0,
              merged: 0,
            });
          }
        },
      );

      it("merges a rename with a concurrent edit of a Save holding both variants", async () => {
        const { a, b, remote, keys } = await variantSaves();
        await a.write("tags.json", after);
        await a.write(path, info({ tags: ["Motion", "motion", "ocean"] }));
        await a.engine.sync();
        await b.write(path, info({ tags: ["Motion", "sea", "blue"] }));
        await b.engine.sync();
        await a.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          const tags = JSON.parse((await mac.read(path)) ?? "").tags;
          expect(tags).toHaveLength(3);
          expect(tags).toEqual(
            expect.arrayContaining(["Motion", "ocean", "blue"]),
          );
        }
      });

      it("follows a rename of one variant without touching the other", async () => {
        const { a, b, remote, keys } = await variantSaves();
        await b.write(other, info({ tags: ["Motion", "motion"] }));
        await b.engine.sync();
        const renamed = variants(
          ["t1", "Animation"],
          ["t2", "motion"],
          ["t3", "sea"],
        );
        await a.write("tags.json", renamed);
        await a.write(path, info({ tags: ["Animation", "motion", "sea"] }));
        await a.engine.sync();
        await b.engine.sync();
        const fresh = device("Fresh", remote, keys);
        await fresh.engine.sync();
        for (const mac of [a, b, fresh]) {
          expect(await mac.read("tags.json")).toBe(renamed);
          expect(JSON.parse((await mac.read(other)) ?? "").tags).toEqual([
            "Animation",
            "motion",
          ]);
        }
      });
    });

    it("keeps independent replacements when only the Save changes", async () => {
      const { a, b } = await sharedSave();
      await a.write(path, info({ tags: ["red"] }));
      await b.write(path, info({ tags: ["blue"] }));
      await a.engine.sync();
      await b.engine.sync();
      await a.engine.sync();
      expect(await a.read(path)).toBe(await b.read(path));
      const tags = JSON.parse((await a.read(path)) ?? "").tags;
      expect(tags).toHaveLength(2);
      expect(tags).toEqual(expect.arrayContaining(["blue", "red"]));
    });
  });

  it("keeps a conflict copy of a note edited on both devices", async () => {
    const { a, b } = await pair();
    await a.write("items/abc.info/note.md", "first");
    await a.engine.sync();
    await b.engine.sync();

    await a.write("items/abc.info/note.md", "from studio");
    await b.write("items/abc.info/note.md", "from laptop");
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    await b.engine.sync();

    const files = await a.list();
    expect(files).toEqual(await b.list());
    const copies = files.filter((path) => path.includes("(conflict from"));
    expect(copies).toHaveLength(1);
    const kept = [
      await a.read("items/abc.info/note.md"),
      await a.read(copies[0] ?? ""),
    ];
    expect(kept.sort((x, y) => (x ?? "").localeCompare(y ?? ""))).toEqual([
      "from laptop",
      "from studio",
    ]);
  });

  it("writes a Save's record after its other files, and reports progress", async () => {
    const { a, remote, keys } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.write("items/abc.info/image.png", randomBytes(40 * 1024));
    await a.write("items/abc.info/note.md", "hello");
    await a.engine.sync();

    const root = mkdtempSync(join(tmpdir(), "pond-sync-order-"));
    roots.push(root);
    const local = createNodeFiles(root);
    const written: Array<string> = [];
    const seen: Array<SyncProgress> = [];
    const engine = createSyncEngine({
      remote,
      keys,
      state: createMemoryStateStore(),
      deviceName: "Order",
      discoverEvery: 1,
      chunkBytes: 16 * 1024,
      concurrency: 1,
      files: {
        ...local,
        async write(path, content, expected) {
          const stat = await local.write(path, content, expected);
          written.push(path);
          return stat;
        },
      },
      onProgress: (progress) => seen.push(progress),
    });
    await engine.sync();

    expect(written.at(-1)).toBe("items/abc.info/info.json");
    expect(seen.at(-1)).toEqual({ phase: "receiving", done: 3, total: 3 });
  });

  it("carries deletions and moves to Trash", async () => {
    const { a, b } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.write("items/abc.info/image.png", randomBytes(20 * 1024));
    await a.write("items/old.info/info.json", info({}));
    await a.engine.sync();
    await b.engine.sync();

    await mkdir(join(a.root, "trash"), { recursive: true });
    await rename(
      join(a.root, "items/abc.info"),
      join(a.root, "trash/abc.info"),
    );
    await rm(join(a.root, "items/old.info"), { recursive: true });
    await a.engine.sync();
    await b.engine.sync();

    expect(await b.list()).toEqual([
      "trash/abc.info/image.png",
      "trash/abc.info/info.json",
    ]);
    expect(await readdir(join(b.root, "items")).catch(() => [])).toEqual([]);
  });

  it("keeps an edit made while another device deleted the file", async () => {
    const { a, b } = await pair();
    await a.write("items/abc.info/info.json", info({ rating: 0 }));
    await a.engine.sync();
    await b.engine.sync();

    await rm(join(a.root, "items/abc.info/info.json"));
    await b.write("items/abc.info/info.json", info({ rating: 3 }));
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();

    expect(await a.read("items/abc.info/info.json")).toBe(info({ rating: 3 }));
    expect(await b.read("items/abc.info/info.json")).toBe(info({ rating: 3 }));
  });

  describe("an edit with the synced file's size and modified time", () => {
    const path = "items/abc.info/info.json";
    const original = info({ rating: 0, order: 0 });
    const edited = info({ rating: 3, order: 0 });
    /** A drive that keeps whole seconds, such as FAT32, gives two quick writes one time. */
    const recent = 1_700_000_000;
    const old = 10;

    /** Both devices synced `original`, and the Laptop's copy has `seconds` as its modified time. */
    async function synced(seconds: number) {
      const { a, remote, keys } = await pair();
      const reads: Array<string> = [];
      const b = device("Laptop", remote, keys, undefined, undefined, 256, {
        now: () => recent * 1000 + 500,
        wrap: (files) => ({
          ...files,
          read(file, offset, length) {
            reads.push(file);
            return files.read(file, offset, length);
          },
        }),
      });
      const write = async (content: string) => {
        await b.write(path, content);
        await utimes(join(b.root, path), seconds, seconds);
      };
      await a.write(path, original);
      await a.engine.sync();
      await b.engine.sync();
      await utimes(join(b.root, path), seconds, seconds);
      await b.engine.sync();
      return { a, b, reads, write };
    }

    it.each([
      { age: "recent", seconds: recent },
      { age: "old", seconds: old },
    ])(
      "survives a delete elsewhere when the time is $age",
      async ({ seconds }) => {
        const { a, b, write } = await synced(seconds);
        await write(edited);
        await rm(join(a.root, path));
        await a.engine.sync();

        await b.engine.sync();
        expect(await b.read(path)).toBe(edited);
        await settle(a, b);
        expect(await a.read(path)).toBe(edited);
        expect(await b.read(path)).toBe(edited);
      },
    );

    it.each([
      { age: "recent", seconds: recent },
      { age: "old", seconds: old },
    ])(
      "merges with an edit elsewhere when the time is $age",
      async ({ seconds }) => {
        const { a, b, write } = await synced(seconds);
        await write(edited);
        await a.write(path, info({ rating: 0, order: 12 }));
        await a.engine.sync();

        await settle(a, b);
        const merged = { schema: 4, rating: 3, order: 12 };
        expect(JSON.parse((await a.read(path)) ?? "")).toEqual(merged);
        expect(JSON.parse((await b.read(path)) ?? "")).toEqual(merged);
      },
    );

    it("goes out when nothing else changed", async () => {
      const { a, b, write } = await synced(recent);
      await write(edited);
      expect((await b.engine.sync()).sent).toBe(1);
      await a.engine.sync();
      expect(await a.read(path)).toBe(edited);
    });

    it.each(["sent", "received", "already here", "changed and changed back"])(
      "goes out right after the file was %s",
      async (how) => {
        const { a, remote, keys } = await pair();
        const stuck = { mtimeMs: recent * 1000 };
        /** A drive whose clock never ticks, so no edit moves a modified time. */
        const b = device("Laptop", remote, keys, undefined, undefined, 256, {
          now: () => stuck.mtimeMs,
          wrap: (files) => ({
            ...files,
            async *walk() {
              for await (const file of files.walk())
                yield { ...file, ...stuck };
            },
            async stat(file) {
              const found = await files.stat(file);
              return found && { ...found, ...stuck };
            },
            async write(file, parts, expected) {
              const written = await files.write(file, parts, expected);
              return written && { ...written, ...stuck };
            },
          }),
        });
        if (how !== "received") await b.write(path, original);
        if (how !== "sent") {
          await a.write(path, original);
          await a.engine.sync();
        }
        await b.engine.sync();
        if (how === "changed and changed back") {
          for (const content of [info({ order: 12 }), original]) {
            await a.write(path, content);
            await a.engine.sync();
          }
          await b.engine.sync();
        }

        await b.write(path, edited);
        expect((await b.engine.sync()).sent).toBe(1);
        await a.engine.sync();
        expect(await a.read(path)).toBe(edited);
      },
    );

    it("survives when it lands during a download", async () => {
      const { a, remote, keys } = await pair();
      await a.write(path, original);
      await a.engine.sync();
      let editing = false;
      const b = device("Laptop", remote, keys, undefined, undefined, 256, {
        wrap: (files) => ({
          ...files,
          async write(file, parts, expected) {
            if (editing) {
              await b.write(path, edited);
              await utimes(join(b.root, path), old, old);
            }
            return files.write(file, parts, expected);
          },
        }),
      });
      await b.engine.sync();
      await utimes(join(b.root, path), old, old);
      await b.engine.sync();

      await a.write(path, info({ rating: 0, order: 12 }));
      await a.engine.sync();
      editing = true;
      expect((await b.engine.sync()).deferred).toBe(1);
      editing = false;
      expect(await b.read(path)).toBe(edited);
      expect((await b.engine.sync()).sent).toBe(1);
    });

    it("costs no reads once a file's time is old enough to trust", async () => {
      const { b, reads } = await synced(old);
      expect((await stat(join(b.root, path))).mtimeMs).toBe(old * 1000);
      reads.length = 0;
      expect(await b.engine.sync()).toMatchObject({ sent: 0, received: 0 });
      expect(reads).toEqual([]);
    });
  });

  it("finishes a sync that was cut off, without sending anything twice", async () => {
    const { remote, a, b } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    remote.failPuts(1, 1);
    await expect(a.engine.sync()).rejects.toThrow("Put failed");

    expect((await a.engine.sync()).sent).toBe(1);
    await b.engine.sync();
    expect(await b.read("items/abc.info/info.json")).toBe(info({}));
    expect(a.state.getCursor(a.engine.device)).toBe(1);
  });

  it("recovers batches it committed but didn't record", async () => {
    const { remote, keys, a } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.engine.sync();

    const lost = createMemoryStateStore();
    lost.setMeta("device", a.engine.device);
    const restarted = device("Studio", remote, keys, lost, a.root);
    expect(await restarted.engine.sync()).toMatchObject({
      sent: 0,
      received: 0,
    });
    expect(lost.getCursor(a.engine.device)).toBe(1);
  });

  it("adopts files both Libraries already had instead of sending them again", async () => {
    const { a, b } = await pair();
    const image = randomBytes(20 * 1024);
    await a.write("items/abc.info/image.png", image);
    await b.write("items/abc.info/image.png", image);
    await a.engine.sync();
    expect(await b.engine.sync()).toMatchObject({ sent: 0, received: 0 });
  });

  it("lets a new device start from a snapshot", async () => {
    const { remote, keys, a } = await pair();
    const snapshotting = device("Studio", remote, keys, a.state, a.root, 2);
    for (let index = 0; index < 5; index += 1) {
      await snapshotting.write(
        `items/${index}.info/info.json`,
        info({ index }),
      );
      await snapshotting.engine.sync();
    }
    const joined = device("Phone", remote, keys);
    const gets = remote.counts.get;
    await joined.engine.sync();
    expect(await joined.list()).toEqual(await snapshotting.list());
    const batchReads = remote.counts.get - gets;
    expect(batchReads).toBeLessThan(5);
  });

  it("refuses paths that would leave the Library", async () => {
    const { remote, keys, a } = await pair();
    const outside = mkdtempSync(join(tmpdir(), "pond-sync-outside-"));
    roots.push(outside);
    const last = await putSealed(
      remote,
      keys,
      remoteKeys.batch("intruder", 1),
      {
        device: "intruder",
        deviceName: "Intruder",
        seq: 1,
        prev: "",
        createdAt: new Date().toISOString(),
        entries: [
          intruderEntry(`../${outside.split("/").at(-1)}/evil`),
          intruderEntry(".hidden/evil"),
          intruderEntry("ok/../../evil"),
        ],
      },
    );
    await putSealed(remote, keys, remoteKeys.head("intruder"), {
      seq: 1,
      last,
      snapshotSeq: 0,
      deviceName: "Intruder",
    });

    await a.engine.sync();
    expect(await readdir(outside)).toEqual([]);
    expect(await a.list()).toEqual([]);
  });

  it("refuses to sync when the Library folder is gone, instead of deleting everything", async () => {
    const { remote, a, b } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.engine.sync();
    await b.engine.sync();

    await rename(a.root, `${a.root}-moved`);
    roots.push(`${a.root}-moved`);
    const puts = remote.counts.put;
    await expect(a.engine.sync()).rejects.toThrow(LibraryFolderMissingError);
    expect(remote.counts.put).toBe(puts);
    await b.engine.sync();
    expect(await b.read("items/abc.info/info.json")).toBe(info({}));
  });

  it("holds a scan that would delete nearly the whole Library", async () => {
    const { remote, a, b } = await pair();
    for (let index = 0; index < 25; index += 1) {
      await a.write(`items/${index}.info/info.json`, info({ index }));
    }
    await a.engine.sync();
    await b.engine.sync();

    await rm(join(a.root, "items"), { recursive: true });
    const puts = remote.counts.put;
    await expect(a.engine.sync()).rejects.toThrow(MassDeleteError);
    expect(remote.counts.put).toBe(puts);
    await b.engine.sync();
    expect(await b.list()).toHaveLength(25);
  });

  it("still sends deleting a few files", async () => {
    const { a, b } = await pair();
    for (let index = 0; index < 25; index += 1) {
      await a.write(`items/${index}.info/info.json`, info({ index }));
    }
    await a.engine.sync();
    await b.engine.sync();

    await rm(join(a.root, "items/3.info"), { recursive: true });
    expect((await a.engine.sync()).sent).toBe(1);
    expect((await b.engine.sync()).removed).toBe(1);
  });

  it("never writes a batch twice when a head write landed but reported failure", async () => {
    const { remote, a, b } = await pair();
    await a.write("items/one.info/info.json", info({ one: true }));
    await a.engine.sync();

    await a.write("items/two.info/info.json", info({ two: true }));
    remote.failPuts(1, 1, true);
    await expect(a.engine.sync()).rejects.toThrow("Put failed");
    await b.engine.sync();
    expect(await b.read("items/two.info/info.json")).toBe(info({ two: true }));

    await a.write("items/three.info/info.json", info({ three: true }));
    expect((await a.engine.sync()).sent).toBe(1);
    expect(a.state.getCursor(a.engine.device)).toBe(3);
    await b.engine.sync();
    expect(await b.list()).toEqual([
      "items/one.info/info.json",
      "items/three.info/info.json",
      "items/two.info/info.json",
    ]);
  });

  it("refuses a batch an old copy of the bucket put back", async () => {
    const { remote, a, b } = await pair();
    await a.write("items/abc.info/info.json", info({ rating: 1 }));
    remote.failPuts(1, 1);
    await expect(a.engine.sync()).rejects.toThrow("Put failed");
    const key = remoteKeys.batch(a.engine.device, 1);
    const uncommitted = remote.objects.get(key);

    await a.write("items/abc.info/info.json", info({ rating: 2 }));
    await a.engine.sync();
    if (uncommitted) remote.objects.set(key, uncommitted);

    await expect(b.engine.sync()).rejects.toThrow(BrokenLogError);
    expect(await b.list()).toEqual([]);
  });

  it("keeps an edit made while a download ran", async () => {
    const { a, remote, keys } = await pair();
    await a.write("items/abc.info/note.md", "one");
    await a.engine.sync();
    let editing = false;
    const b = device("Laptop", remote, keys, undefined, undefined, 256, {
      wrap: (files) => ({
        ...files,
        async write(path, parts, expected) {
          if (editing) {
            await writeFile(join(b.root, path), "typed during the download");
          }
          return files.write(path, parts, expected);
        },
      }),
    });
    await b.engine.sync();

    await a.write("items/abc.info/note.md", "two");
    await a.engine.sync();
    editing = true;
    expect((await b.engine.sync()).deferred).toBe(1);
    editing = false;
    expect(await b.read("items/abc.info/note.md")).toBe(
      "typed during the download",
    );
  });

  it.runIf(ignoresCase())(
    "carries a rename that only changes case without deleting the file",
    async () => {
      const { a, b } = await pair();
      await a.write("items/abc.info/Note.md", "keep me");
      await a.engine.sync();
      await b.engine.sync();

      await rename(
        join(a.root, "items/abc.info/Note.md"),
        join(a.root, "items/abc.info/note.md"),
      );
      await a.engine.sync();
      await b.engine.sync();
      await a.engine.sync();

      for (const side of [a, b]) {
        expect(await side.list()).toEqual(["items/abc.info/note.md"]);
        expect(await side.read("items/abc.info/note.md")).toBe("keep me");
      }
    },
  );

  it("doesn't send deletes for files the Library stopped including", async () => {
    const { a, b, remote, keys } = await pair();
    await a.write("items/abc.info/info.json", info({}));
    await a.write("cache/abc.bin", "cached");
    await a.engine.sync();
    await b.engine.sync();

    const narrowed = device("Studio", remote, keys, a.state, a.root, 256, {
      include: (path) => !path.startsWith("cache"),
    });
    expect((await narrowed.engine.sync()).sent).toBe(0);
    await b.engine.sync();
    expect(await b.read("cache/abc.bin")).toBe("cached");
  });

  it("starts as a new device when its state was copied to another computer", async () => {
    const { remote, keys, a, b } = await pair();
    const first = device("Studio", remote, keys, a.state, a.root, 256, {
      machineId: "mac-1",
    });
    await first.write("items/abc.info/info.json", info({}));
    await first.engine.sync();

    const copied = device("Studio", remote, keys, a.state, a.root, 256, {
      machineId: "mac-2",
    });
    expect(copied.engine.device).not.toBe(first.engine.device);
    await copied.write("items/new.info/info.json", info({ fresh: true }));
    expect((await copied.engine.sync()).sent).toBe(1);
    await b.engine.sync();
    expect(await b.list()).toEqual([
      "items/abc.info/info.json",
      "items/new.info/info.json",
    ]);
  });

  it("won't write through a symlinked folder that leaves the Library", async () => {
    const { a, b } = await pair();
    const outside = mkdtempSync(join(tmpdir(), "pond-sync-outside-"));
    roots.push(outside);
    await b.write("items/abc.info/linked/evil.md", "evil");
    await b.write("items/abc.info/info.json", info({}));
    await b.engine.sync();

    await mkdir(join(a.root, "items/abc.info"), { recursive: true });
    await symlink(outside, join(a.root, "items/abc.info/linked"));
    const report = await a.engine.sync();
    expect(report.deferred).toBe(1);
    expect(await readdir(outside)).toEqual([]);
    expect(await a.read("items/abc.info/info.json")).toBe(info({}));
  });

  it("lets the rest sync when a path is a file here and a folder elsewhere", async () => {
    const { a, b } = await pair();
    await a.write("items/abc.info/extra", "a file");
    await b.write("items/abc.info/extra/inner.md", "a folder");
    await b.write("items/abc.info/info.json", info({}));
    await a.engine.sync();
    await b.engine.sync();
    const report = await a.engine.sync();
    expect(report.deferred).toBeGreaterThan(0);
    expect(await a.read("items/abc.info/info.json")).toBe(info({}));
  });
});
