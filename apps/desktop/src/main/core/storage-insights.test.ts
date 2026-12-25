import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import type { Db } from "../db";
import {
  duplicateStorage,
  largestFiles,
  largestSaves,
  storageAttribution,
} from "./storage-insights";
import type { LargestFilesInput } from "./storage-insights";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

interface FileFixture {
  kind?: string;
  path?: string;
  sha256: string;
  size?: number | null;
}

interface SaveFixture {
  id: string;
  source?: string;
  url?: string;
  title?: string | null;
  mediaType?: string;
  siteName?: string;
  rawJson?: unknown;
  status?: string;
  fileSize?: number;
  files?: Array<FileFixture>;
  deleted?: boolean;
  folders?: Array<string>;
}

function open(
  fixtures: Array<SaveFixture>,
  folders: Array<{ id: string; parentId: string | null }> = [],
): Db {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  const folder = raw.prepare(
    "insert into folders(id,parent_id,name) values(?,?,?)",
  );
  for (const entry of folders) folder.run(entry.id, entry.parentId, entry.id);
  const insert = raw.prepare(
    "insert into saves(id,source,source_id,url,status,title,media_type,site_name,raw_json,file_size,files,deleted_at) values(?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const member = raw.prepare(
    "insert into save_folders(save_id,folder_id) values(?,?)",
  );
  for (const save of fixtures) {
    const entries = save.files ?? [];
    const sized = entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
    insert.run(
      save.id,
      save.source ?? "web",
      save.id,
      save.url ?? `https://example.com/${save.id}`,
      save.status ?? "complete",
      save.title === undefined ? save.id : save.title,
      save.mediaType ?? null,
      save.siteName ?? null,
      save.rawJson ? JSON.stringify(save.rawJson) : null,
      save.fileSize ?? sized,
      JSON.stringify(entries),
      save.deleted ? Date.now() : null,
    );
    for (const id of save.folders ?? []) member.run(save.id, id);
  }
  return wrapSqlite(raw);
}

function file(
  path: string,
  size: number | null | undefined,
  kind = "image",
  sha256 = path,
): FileFixture {
  return { kind, path, sha256, size };
}

function searchable(): Db {
  return open([
    {
      id: "titled",
      url: "https://example.com/harbor",
      title: "Sunset Reel",
      fileSize: 300,
    },
    {
      id: "untitled",
      url: "https://example.com/harbor-tour",
      title: null,
      fileSize: 200,
    },
    {
      id: "other",
      url: "https://example.com/forest",
      title: "Forest Walk",
      fileSize: 100,
    },
  ]);
}

function ids(db: Db, search: string) {
  return largestSaves(db, { limit: 10, search }).saves.map((save) => save.id);
}

function attributionDb() {
  return open([
    {
      id: "clip",
      source: "local",
      mediaType: "video",
      files: [file("clip.mp4", 700, "video"), file("clip.jpg", 100)],
    },
    {
      id: "still",
      source: "local",
      mediaType: "image",
      fileSize: 50,
      files: [file("still.jpg", 200), file("still-2.jpg", undefined)],
    },
    { id: "trashed", deleted: true, files: [file("old.mp4", 9000)] },
  ]);
}

function folderDb() {
  return open(
    [
      { id: "a", files: [file("a.jpg", 100)], folders: ["work", "client"] },
      { id: "b", files: [file("b.jpg", 40)], folders: ["client"] },
      { id: "c", files: [file("c.jpg", 10)], folders: ["home"] },
      {
        id: "gone",
        deleted: true,
        files: [file("gone.jpg", 999)],
        folders: ["work"],
      },
    ],
    [
      { id: "work", parentId: null },
      { id: "client", parentId: "work" },
      { id: "home", parentId: null },
    ],
  );
}

describe.skipIf(!nativeAvailable())("largest Saves", () => {
  it("matches the URL of a Save that has a title", () => {
    expect(ids(searchable(), "harbor")).toEqual(["titled", "untitled"]);
  });

  it("matches the title without regard to case", () => {
    expect(ids(searchable(), "sunset")).toEqual(["titled"]);
  });

  it("ranks smallest first when asked", () => {
    const rows = largestSaves(searchable(), { limit: 10, order: "smallest" });
    expect(rows.saves.map((save) => save.id)).toEqual([
      "other",
      "untitled",
      "titled",
    ]);
  });

  it("keeps only Saves at or above a minimum size", () => {
    const rows = largestSaves(searchable(), { limit: 10, minBytes: 200 });
    expect(rows.saves.map((save) => save.id)).toEqual(["titled", "untitled"]);
  });
});

function files(input: Partial<LargestFilesInput> = {}) {
  const db = open([
    {
      id: "reel",
      files: [
        file("media/reel.mp4", 900, "video"),
        file("thumb.webp", 20, "thumbnail"),
      ],
    },
    { id: "photo", files: [file("photo.PNG", 400)] },
    { id: "trashed", deleted: true, files: [file("gone.mp4", 5000)] },
  ]);
  return largestFiles(db, { limit: 10, ...input });
}

function names(input: Partial<LargestFilesInput>) {
  return files(input).files.map((row) => row.name);
}

describe.skipIf(!nativeAvailable())("largest files", () => {
  it("ranks single files across Saves and leaves Trash out", () => {
    const saves = files().files.map((row) => row.saveId);
    expect(saves).toEqual(["reel", "photo", "reel"]);
  });

  it("returns the file name, never its folder", () => {
    expect(files({ limit: 1 }).files[0]).toMatchObject({
      fileIndex: 0,
      name: "reel.mp4",
      kind: "video",
      extension: "mp4",
      size: 900,
    });
  });

  it("filters by extension without regard to case", () => {
    expect(names({ extension: "png" })).toEqual(["photo.PNG"]);
  });

  it("filters by kind and searches file names", () => {
    expect(names({ kind: "thumbnail" })).toEqual(["thumb.webp"]);
    expect(names({ search: "PHOTO" })).toEqual(["photo.PNG"]);
  });

  it("offers kinds and extensions that have sized files", () => {
    const facets = files();
    expect(facets.kinds).toEqual(["image", "thumbnail", "video"]);
    expect(facets.extensions).toEqual(["mp4", "png", "webp"]);
  });
});

describe.skipIf(!nativeAvailable())("storage attribution", () => {
  it("sums every recorded file size, not the first file alone", () => {
    const result = storageAttribution(attributionDb());
    expect(result.totalBytes).toBe(1000);
    expect(result.saves).toBe(2);
    expect(result.types).toEqual([
      { key: "video", bytes: 800, saves: 1 },
      { key: "image", bytes: 200, saves: 1 },
    ]);
  });

  it("groups by the source identity the Library filters on", () => {
    expect(storageAttribution(attributionDb()).sources).toEqual([
      { key: "local", bytes: 1000, saves: 2 },
    ]);
  });

  it("groups by file extension and counts each Save once", () => {
    expect(storageAttribution(attributionDb()).extensions).toEqual([
      { key: "mp4", bytes: 700, saves: 1 },
      { key: "jpg", bytes: 300, saves: 2 },
    ]);
  });

  it("reports files without a recorded size instead of counting them", () => {
    expect(storageAttribution(attributionDb()).unsizedFiles).toBe(1);
  });
});

describe.skipIf(!nativeAvailable())("folder storage", () => {
  it("rolls subfolders into their top-level folder once per Save", () => {
    expect(storageAttribution(folderDb()).folders).toEqual([
      { id: "work", name: "work", bytes: 140, saves: 2 },
      { id: "home", name: "home", bytes: 10, saves: 1 },
    ]);
  });
});

/** Every case that can put a file in the wrong group, or leave one out. */
function oddLibrary(): Db {
  return open(
    [
      {
        id: "shoe",
        url: "https://www.shop.example/shoe",
        mediaType: "image",
        rawJson: { capture: { extras: { product: true } } },
        files: [
          file("items/shoe.info/Shoe.JPG", 100, "original"),
          file("items/shoe.info/back.jpg", 50, "original"),
          file("items/shoe.info/readme", 5, "other"),
          file("items/shoe.info/thumb.webp", null, "thumbnail"),
        ],
        folders: ["orphan", "leaf", "branch", "loop-a", "attic"],
      },
      {
        id: "clip",
        siteName: " WWW.YouTu.be ",
        mediaType: "video",
        files: [
          file(String.raw`items\clip.info\Shoe.mp4`, 300, "video"),
          file("items/clip.info/thumb.webp", 20, "thumbnail"),
        ],
        folders: ["leaf"],
      },
      {
        id: "scan",
        source: "local",
        mediaType: "Image",
        files: [file("items/scan.info/scan.png", 155, "original")],
        folders: ["root"],
      },
      {
        id: "untyped",
        source: "Feed",
        url: "not a url",
        files: [
          { sha256: "", size: 7 },
          file("items/untyped.info/ÉTÉ.xyz", 155),
        ],
      },
      {
        id: "unsized",
        files: [
          file("a.jpg", undefined),
          file("b.jpg", null),
          file("c.jpg", 0),
          file("d.jpg", -5),
        ],
        folders: ["root"],
      },
      { id: "fileless", files: [], folders: ["root"] },
      { id: "skipped", status: "skipped", files: [file("s.gif", 9000)] },
      {
        id: "trashed",
        deleted: true,
        files: [file("t.gif", 9000), file("u.gif", undefined)],
        folders: ["root"],
      },
    ],
    [
      { id: "root", parentId: null },
      { id: "branch", parentId: "root" },
      { id: "leaf", parentId: "branch" },
      { id: "orphan", parentId: "deleted-folder" },
      { id: "loop-a", parentId: "loop-b" },
      { id: "loop-b", parentId: "loop-a" },
      { id: "attic", parentId: null },
      { id: "bare", parentId: null },
    ],
  );
}

function oddFiles(input: Partial<LargestFilesInput> = {}) {
  return largestFiles(oddLibrary(), { limit: 50, ...input }).files.map(
    (row) => `${row.saveId}:${row.fileIndex}`,
  );
}

describe.skipIf(!nativeAvailable())("an odd Library", () => {
  it("splits every recorded byte the way the Library filters do", () => {
    expect(storageAttribution(oddLibrary())).toEqual({
      totalBytes: 792,
      saves: 4,
      unsizedFiles: 5,
      types: [
        { key: "link", bytes: 320, saves: 1 },
        { key: "product", bytes: 155, saves: 1 },
        { key: "image", bytes: 155, saves: 1 },
      ],
      sources: [
        { key: "youtube.com", bytes: 320, saves: 1 },
        { key: "feed", bytes: 162, saves: 1 },
        { key: "shop.example", bytes: 155, saves: 1 },
        { key: "local", bytes: 155, saves: 1 },
      ],
      extensions: [
        { key: "mp4", bytes: 300, saves: 1 },
        { key: "xyz", bytes: 155, saves: 1 },
        { key: "png", bytes: 155, saves: 1 },
        { key: "jpg", bytes: 150, saves: 1 },
        { key: "webp", bytes: 20, saves: 1 },
      ],
      folders: [
        { id: "root", name: "root", bytes: 630, saves: 3 },
        { id: "attic", name: "attic", bytes: 155, saves: 1 },
        { id: "orphan", name: "orphan", bytes: 155, saves: 1 },
      ],
    });
  });

  it("ranks equal files by Save and position in both orders", () => {
    const ranked = ["clip:0", "scan:0", "untyped:1", "shoe:0", "shoe:1"];
    const small = ["clip:1", "untyped:0", "shoe:2"];
    expect(oddFiles()).toEqual([...ranked, ...small]);
    expect(oddFiles({ limit: 2 })).toEqual(ranked.slice(0, 2));
    expect(oddFiles({ order: "smallest" })).toEqual([
      "shoe:2",
      "untyped:0",
      "clip:1",
      "shoe:1",
      "shoe:0",
      "scan:0",
      "untyped:1",
      "clip:0",
    ]);
  });

  it("folds only ASCII case, like the SQL search it replaced", () => {
    expect(oddFiles({ search: "t" })).toContain("untyped:1");
    expect(oddFiles({ search: "é" })).toEqual([]);
  });

  it("searches the whole path and combines with the other filters", () => {
    expect(oddFiles({ search: " SHOE " })).toEqual([
      "clip:0",
      "shoe:0",
      "shoe:1",
      "shoe:2",
    ]);
    expect(oddFiles({ search: "shoe", extension: "jpg" })).toEqual([
      "shoe:0",
      "shoe:1",
    ]);
    expect(oddFiles({ search: "shoe", kind: "other" })).toEqual(["shoe:2"]);
    expect(oddFiles({ kind: "file" })).toEqual(["untyped:0"]);
    expect(oddFiles({ search: "%" })).toEqual([]);
  });

  it("offers every kind and extension whatever the filters", () => {
    const { files, kinds, extensions } = largestFiles(oddLibrary(), {
      limit: 1,
      search: "nothing",
    });
    expect(files).toEqual([]);
    expect(kinds).toEqual([
      "file",
      "image",
      "original",
      "other",
      "thumbnail",
      "video",
    ]);
    expect(extensions).toEqual(["mp4", "xyz", "png", "jpg", "webp"]);
  });

  it("names a file without its folder on every system", () => {
    const [first] = largestFiles(oddLibrary(), { limit: 1 }).files;
    expect(first).toMatchObject({ name: "Shoe.mp4", extension: "mp4" });
  });
});

/** How many times the statements `run` prepares read the `saves` table. */
function libraryReads(db: Db, run: () => void): number {
  const prepare = vi.spyOn(db.$raw, "prepare");
  run();
  const statements = prepare.mock.calls.map(([query]) => query);
  prepare.mockRestore();
  return statements.join(";").match(/\bfrom\s+"?saves\b/gi)?.length ?? 0;
}

describe.skipIf(!nativeAvailable())("one read of the Library", () => {
  it("adds up every split", () => {
    const db = oddLibrary();
    expect(libraryReads(db, () => storageAttribution(db))).toBe(1);
  });

  it("ranks files and lists the filters", () => {
    const db = oddLibrary();
    const read = () => largestFiles(db, { limit: 50, search: "shoe" });
    expect(libraryReads(db, read)).toBe(1);
  });
});

describe.skipIf(!nativeAvailable())("duplicate storage", () => {
  it("counts every exact copy past the first, ignoring previews", () => {
    const result = duplicateStorage(
      open([
        {
          id: "first",
          files: [
            file("one.png", 300, "image", "same"),
            file("first-thumb.webp", 10, "thumbnail"),
          ],
        },
        {
          id: "second",
          files: [
            file("two.png", 300, "image", "same"),
            file("second-thumb.webp", 12, "thumbnail"),
          ],
        },
        { id: "third", files: [file("three.png", 300, "image", "same")] },
        { id: "unique", files: [file("unique.png", 500)] },
      ]),
    );
    expect(result).toMatchObject({ groups: 1, saves: 3, extraBytes: 600 });
    expect([...result.ids].sort()).toEqual(["first", "second", "third"]);
  });

  it("leaves Trash out of duplicate groups", () => {
    const result = duplicateStorage(
      open([
        { id: "kept", files: [file("a.png", 300, "image", "same")] },
        {
          id: "trashed",
          deleted: true,
          files: [file("b.png", 300, "image", "same")],
        },
      ]),
    );
    expect(result).toMatchObject({ groups: 0, saves: 0, extraBytes: 0 });
  });
});
