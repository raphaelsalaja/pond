import { saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import Database from "better-sqlite3";
import { count, desc } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { LibraryQueryRequest } from "../../shared/library-query";
import { isNoteSaveRow, isTextSaveRow } from "../../shared/note-saves";
import { recentlyAddedSince } from "../../shared/recently-added";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import { queryFolderSummaries } from "./folder-summaries";
import {
  libraryQueryWhere,
  queryLibraryIds,
  queryLibraryPage,
} from "./library-query";
import { querySidebarCounts } from "./sidebar-counts";
import { countSplitPosts, querySplitPosts } from "./split-posts";
import { syncBaselineWhere } from "./sync/sync-baseline";

function nativeAvailable() {
  try {
    const db = new Database(":memory:");
    db.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}
const raw = (sourceId: string, media: Array<number>) =>
  JSON.stringify({ capture: {}, split: { sourceId, media } });

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});
function setup() {
  const library = seededLibrary();
  opened.push(library.sqlite);
  return library;
}
function seededLibrary() {
  const sqlite = new Database(":memory:");
  initializePondSchema(sqlite, () => false);
  const db = Object.assign(
    drizzle(sqlite, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: sqlite },
  );
  const insert = sqlite.prepare(
    "insert into saves (id, source, source_id, url, title, saved_at, created_at, status, media_type) values (?, 'local', ?, 'pond:test', ?, ?, ?, 'complete', 'text')",
  );
  sqlite.transaction(() => {
    for (let i = 0; i < 1200; i++) {
      insert.run(
        String(i).padStart(4, "0"),
        String(i),
        `reference blue sky ${i}`,
        i,
        i,
      );
    }
  })();
  return { db, sqlite };
}

const file = (path: string, kind = "text_file") => ({ kind, path });

describe.skipIf(!nativeAvailable())("authoritative library query", () => {
  let paging: ReturnType<typeof seededLibrary> | null = null;

  beforeAll(() => {
    paging = seededLibrary();
    paging.sqlite.exec(`
      update saves set saved_at = cast(cast(id as integer) / 7 as integer),
        title = 'Title ' || (cast(id as integer) % 9),
        rating = case when cast(id as integer)%3=0 then null else 2 end;
      update saves set deleted_at=1 where id='0003';
      update saves set status='ingesting' where id='0004';
      insert into folders(id,name) values ('subset','Subset');
      insert into save_folders(save_id,folder_id) select id,'subset' from saves where cast(id as integer)%2=0;
    `);
  });

  afterAll(() => {
    paging?.sqlite.close();
  });

  for (const sortKey of ["savedAt", "title", "rating"]) {
    for (const sortDir of ["asc", "desc"] as const) {
      for (const pins of [[], ["0000", "0003", "0004", "1199", "missing"]]) {
        for (const scope of ["all", "folder", "empty"]) {
          it(`differential paging ${sortKey}/${sortDir}/${pins.length}/${scope}`, async () => {
            if (!paging) {
              throw new Error("Paging library was not seeded");
            }
            const { db } = paging;
            const request: LibraryQueryRequest = {
              query: EMPTY_QUERY,
              sortKey,
              sortDir,
              limit: 43,
            };
            if (scope !== "all") {
              request.scope = {
                folderIds: [scope === "empty" ? "empty" : "subset"],
              };
            }
            const expected = await queryLibraryIds(
              db,
              "library",
              request,
              [],
              pins,
            );
            expect(expected.ids).toHaveLength(
              scope === "all" ? 1198 : scope === "empty" ? 0 : 599,
            );
            let page = await queryLibraryPage(db, "library", request, [], pins);
            const ids = [...page.ids];
            expect(page.total).toBe(expected.ids.length);
            for (let pages = 0; page.nextCursor; pages++) {
              expect(pages).toBeLessThan(30);
              page = await queryLibraryPage(
                db,
                "library",
                { ...request, cursor: page.nextCursor },
                [],
                pins,
              );
              expect(page.total).toBe(expected.ids.length);
              ids.push(...page.ids);
            }
            expect(ids).toEqual(expected.ids);
            expect(new Set(ids).size).toBe(ids.length);
          });
        }
      }
    }
  }

  for (const sortDir of ["asc", "desc"] as const) {
    it(`keeps legacy recency cursors and exact totals after writes: ${sortDir}`, async () => {
      const { db, sqlite } = setup();
      sqlite.exec(
        "update saves set saved_at=cast(cast(id as integer)/10 as integer)",
      );
      const request: LibraryQueryRequest = {
        query: EMPTY_QUERY,
        sortKey: "savedAt",
        sortDir,
        limit: 7,
      };
      const first = await queryLibraryPage(db, "library", request);
      const cursor = {
        value: sortDir === "desc" ? 119 : 0,
        id: sortDir === "desc" ? "1193" : "0003",
        libraryId: "library",
        sortSignature: `savedAt:${sortDir}:pond::[]`,
      };
      expect(first.nextCursor).toEqual(cursor);
      const remainingId = sortDir === "desc" ? "1192" : "0002";
      sqlite
        .prepare("update saves set deleted_at=1 where id=?")
        .run(remainingId);
      sqlite.exec(
        "insert into saves(id,source,source_id,url,saved_at,status) values ('new','local','new','pond:new',50,'complete')",
      );
      const all = await queryLibraryIds(db, "library", request);
      let page = await queryLibraryPage(db, "library", { ...request, cursor });
      const rest = [...page.ids];
      expect(page.total).toBe(1200);
      while (page.nextCursor) {
        page = await queryLibraryPage(db, "library", {
          ...request,
          limit: 127,
          cursor: page.nextCursor,
        });
        expect(page.total).toBe(1200);
        rest.push(...page.ids);
      }
      expect(rest).toEqual(all.ids.slice(all.ids.indexOf(cursor.id) + 1));
      expect(new Set(rest).size).toBe(rest.length);
      await expect(
        queryLibraryPage(db, "library", {
          ...request,
          sortDir: sortDir === "asc" ? "desc" : "asc",
          cursor,
        }),
      ).rejects.toMatchObject({ code: "stale_cursor" });
    });
  }

  it("counts the full library and folder membership beyond the renderer page", () => {
    const { db, sqlite } = setup();
    sqlite.exec(
      "insert into folders(id,name) values ('all','All');insert into save_folders(save_id,folder_id) select id,'all' from saves;update saves set deleted_at=1 where id='0000'",
    );
    expect(querySidebarCounts(db)).toEqual({
      library: 1199,
      uncategorized: 0,
      untagged: 1199,
      recentlyAdded: 0,
      recentlyUsed: 0,
      splitPosts: 0,
      notes: 1199,
      textSaves: 1199,
      inbox: 0,
      inboxSnoozed: 0,
      trash: 1,
      folders: { all: 1199 },
      foldersDownloading: {},
    });
  });
  it("reads live counts, the default page order and Account counts from narrow indexes", () => {
    const { db, sqlite } = setup();
    const plan = (query: SQL) => {
      const compiled = new SQLiteSyncDialect().sqlToQuery(query);
      return sqlite
        .prepare(`explain query plan ${compiled.sql}`)
        .all(...compiled.params)
        .map((row) => z.object({ detail: z.string() }).parse(row).detail)
        .join("\n");
    };
    const live = libraryQueryWhere({ query: EMPTY_QUERY });
    for (const analyzed of [false, true]) {
      if (analyzed) sqlite.exec("analyze");
      const counted = plan(
        db.select({ n: count() }).from(saves).where(live).getSQL(),
      );
      expect(counted).toContain("COVERING INDEX saves_live_idx");
      const ordered = plan(
        db
          .select({ id: saves.id })
          .from(saves)
          .where(live)
          .orderBy(desc(saves.savedAt), desc(saves.id))
          .limit(251)
          .getSQL(),
      );
      expect(ordered).toContain("saves_live_idx");
      expect(ordered).not.toContain("TEMP B-TREE");
      const account = plan(
        db
          .select({ n: count() })
          .from(saves)
          .where(syncBaselineWhere({ id: "account", source: "twitter" }))
          .getSQL(),
      );
      expect(account).toContain("COVERING INDEX saves_live_account_idx");
    }
  });
  it("lists and counts Note Saves the way the renderer reads them", async () => {
    const { db, sqlite } = setup();
    const rows = [
      {
        id: "0001",
        source: "local",
        mediaType: "text",
        files: [file("note.md")],
      },
      {
        id: "0002",
        source: "local",
        mediaType: "text",
        files: [file("Plan.MARKDOWN")],
      },
      {
        id: "0003",
        source: "web",
        mediaType: "text",
        files: [file("readme.md")],
      },
      { id: "0004", source: "local", mediaType: "text", files: [] },
      {
        id: "0005",
        source: "local",
        mediaType: "text",
        files: [file("notes.txt")],
      },
      {
        id: "0006",
        source: "local",
        mediaType: "text",
        files: [file("thumbnail.png", "thumbnail")],
      },
      {
        id: "0007",
        source: "local",
        mediaType: "image",
        files: [file("shot.png", "image")],
      },
      {
        id: "0008",
        source: "twitter",
        mediaType: "text",
        files: [file("post.md")],
      },
      { id: "0009", source: "web", mediaType: "text", files: [] },
      {
        id: "0010",
        source: "local",
        mediaType: "Text",
        files: [file("note.md"), file("pasted.png", "image")],
      },
    ];
    const update = sqlite.prepare(
      "update saves set source = ?, media_type = ?, files = ? where id = ?",
    );
    sqlite.transaction(() => {
      sqlite.exec(
        'update saves set media_type = \'image\', files = \'[{"kind":"image","path":"a.png"}]\'',
      );
      for (const row of rows) {
        update.run(
          row.source,
          row.mediaType,
          JSON.stringify(row.files),
          row.id,
        );
      }
    })();
    const notes = rows.flatMap((row) => (isNoteSaveRow(row) ? [row.id] : []));
    expect(notes).toEqual(["0001", "0002", "0003", "0004", "0006", "0010"]);

    expect(querySidebarCounts(db).notes).toBe(notes.length);
    const page = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      scope: { notes: true },
      sortKey: "savedAt",
      sortDir: "asc",
    });
    expect(page.ids).toEqual(notes);
    expect(page.total).toBe(notes.length);
  });
  it("lists and counts All Text Saves the way the renderer reads them", async () => {
    const { db, sqlite } = setup();
    const rows = [
      {
        id: "0001",
        source: "local",
        mediaType: "text",
        files: [file("note.md")],
      },
      { id: "0002", source: "local", mediaType: "text", files: [] },
      {
        id: "0003",
        source: "reddit",
        mediaType: "text",
        files: [file("thumbnail.png", "thumbnail")],
      },
      {
        id: "0004",
        source: "web",
        mediaType: "link",
        files: [file("article.html", "article"), file("cover.png", "image")],
      },
      {
        id: "0005",
        source: "web",
        mediaType: "link",
        files: [file("cover.png", "thumbnail")],
      },
      {
        id: "0006",
        source: "twitter",
        mediaType: "text",
        files: [file("article.html", "article")],
      },
      { id: "0007", source: "threads", mediaType: "Text", files: [] },
      {
        id: "0008",
        source: "local",
        mediaType: "text",
        files: [file("notes.txt")],
      },
      {
        id: "0009",
        source: "local",
        mediaType: "image",
        files: [file("shot.png", "image")],
      },
      { id: "0010", source: "bluesky", mediaType: "TEXT", files: [] },
    ];
    const update = sqlite.prepare(
      "update saves set source = ?, media_type = ?, files = ? where id = ?",
    );
    sqlite.transaction(() => {
      sqlite.exec(
        'update saves set media_type = \'image\', files = \'[{"kind":"image","path":"a.png"}]\'',
      );
      for (const row of rows) {
        update.run(
          row.source,
          row.mediaType,
          JSON.stringify(row.files),
          row.id,
        );
      }
    })();
    const notes = rows.flatMap((row) => (isNoteSaveRow(row) ? [row.id] : []));
    const text = rows.flatMap((row) => (isTextSaveRow(row) ? [row.id] : []));
    expect(text).toEqual(["0001", "0002", "0003", "0004", "0008", "0010"]);
    expect(notes.every((id) => text.includes(id))).toBe(true);

    const counts = querySidebarCounts(db);
    expect(counts.notes).toBe(notes.length);
    expect(counts.textSaves).toBe(text.length);
    const page = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      scope: { textSaves: true },
      sortKey: "savedAt",
      sortDir: "asc",
    });
    expect(page.ids).toEqual(text);
    expect(page.total).toBe(text.length);
  });
  it("sorts Notes by when they were last edited, falling back to when they were made", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      update saves set edited_at = 5000 where id = '0002';
      update saves set edited_at = 900 where id = '0004';
      update saves set edited_at = 3000 where id = '1100';
    `);
    const request: LibraryQueryRequest = {
      query: EMPTY_QUERY,
      sortKey: "editedAt",
      sortDir: "desc",
      limit: 4,
    };
    const first = await queryLibraryPage(db, "library", request);
    expect(first.ids).toEqual(["0002", "1100", "1199", "1198"]);
    const ids = [...first.ids];
    let page = first;
    for (let pages = 0; page.nextCursor && pages < 400; pages++) {
      page = await queryLibraryPage(db, "library", {
        ...request,
        cursor: page.nextCursor,
      });
      ids.push(...page.ids);
    }
    expect(ids).toHaveLength(1200);
    expect(new Set(ids).size).toBe(1200);
    /** Edited at 900, it reads after every Note made after 900 and before the rest. */
    expect(ids.indexOf("0004")).toBe(ids.indexOf("0900") + 1);
  });

  it("groups split posts and pages one post in post order", async () => {
    const { db, sqlite } = setup();
    const split = sqlite.prepare(
      "update saves set source = ?, raw_slim = ? where id = ?",
    );
    split.run("instagram", raw("DAbC", [0]), "0010");
    split.run("instagram", raw("DAbC", [2]), "0011");
    split.run("instagram", raw("DAbC", [1]), "0012");
    split.run("instagram", raw("DAbC", []), "0013");
    split.run("instagram", raw("dabc", [0]), "0020");
    split.run("instagram", raw("dabc", [1]), "0021");
    split.run("x", raw("DAbC", [0]), "0030");
    sqlite.exec("update saves set deleted_at=1 where id='0021'");

    expect(querySplitPosts(db)).toEqual([
      {
        key: "instagram:DAbC",
        source: "instagram",
        title: "reference blue sky 10",
        saveIds: ["0010", "0012", "0011", "0013"],
        savedAt: 13,
      },
    ]);
    expect(countSplitPosts(db)).toBe(1);
    expect(querySidebarCounts(db).splitPosts).toBe(1);

    const request: LibraryQueryRequest = {
      query: {
        combinator: "and",
        rules: [{ field: "post", operator: "eq", value: "instagram:DAbC" }],
      },
      sortKey: "post",
      sortDir: "asc",
      limit: 2,
    };
    const first = await queryLibraryPage(db, "library", request);
    expect(first.ids).toEqual(["0010", "0012"]);
    const rest = await queryLibraryPage(db, "library", {
      ...request,
      cursor: first.nextCursor,
    });
    expect(rest.ids).toEqual(["0011", "0013"]);
  });
  it("counts distinct saves across each folder subtree", () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      insert into folders(id,name,parent_id) values
        ('root','Root',null),
        ('child','Child','root'),
        ('leaf','Leaf','child'),
        ('empty','Empty',null);
      insert into save_folders(save_id,folder_id) values
        ('0001','root'),
        ('0002','child'),
        ('0003','root'),
        ('0003','child'),
        ('0004','leaf'),
        ('0005','child');
      update saves set deleted_at=1 where id='0005';
    `);
    expect(querySidebarCounts(db).folders).toEqual({
      root: 4,
      child: 3,
      leaf: 1,
    });
  });
  it("counts recently used saves that are still in the library", () => {
    const { db, sqlite } = setup();
    sqlite.exec("update saves set deleted_at=1 where id='0001'");
    sqlite.exec("update saves set status='ingesting' where id='0002'");
    expect(
      querySidebarCounts(db, [], ["0000", "0001", "0002", "missing"]),
    ).toMatchObject({
      recentlyUsed: 1,
    });
  });
  it("counts and lists saves added in the last week", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      update saves set deleted_at=1 where id='1199';
      update saves set status='ingesting' where id='1198';
    `);
    const week = -recentlyAddedSince(0);
    const now = week + 1195;
    expect(querySidebarCounts(db, [], [], now).recentlyAdded).toBe(3);
    const result = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      sortKey: "savedAt",
      scope: { savedSince: recentlyAddedSince(now) },
    });
    expect(result.ids).toEqual(["1197", "1196", "1195"]);
  });
  it("summarizes direct child folders and picks the newest visual cover", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      insert into folders(id,name,parent_id,sort_order) values
        ('root','Root',null,0),
        ('first','First','root',0),
        ('second','Second','root',1),
        ('nested','Nested','first',0);
      insert into save_folders(save_id,folder_id) values
        ('0001','first'),
        ('0002','first'),
        ('0003','first'),
        ('0004','first'),
        ('0005','nested'),
        ('0006','first');
      update saves set media_type='image' where id='0001';
      update saves set media_type='video' where id='0002';
      update saves set media_type='image', deleted_at=1 where id='0003';
      update saves set media_type='image', status='ingesting' where id='0004';
      update saves set media_type='image' where id='0005';
    `);

    expect(await queryFolderSummaries(db, "root")).toEqual([
      {
        id: "first",
        directSaveCount: 3,
        downloadingCount: 1,
        childFolderCount: 1,
        previewSaveIds: ["0006", "0005", "0002", "0001"],
      },
      {
        id: "second",
        directSaveCount: 0,
        downloadingCount: 0,
        childFolderCount: 0,
        previewSaveIds: [],
      },
    ]);
  });
  it("applies folder and keyword scope before limiting global hits", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(
      "insert into folders(id,name) values ('older','Older'); insert into save_folders(save_id,folder_id) values ('0001','older')",
    );
    const result = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      keywords: '"blue sky" -red',
      scope: { folderIds: ["older"] },
      limit: 10,
    });
    expect(result.ids).toEqual(["0001"]);
    expect(result.total).toBe(1);
  });
  it("keeps a single keyword inside folder and Trash scope", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      insert into folders(id,name) values ('older','Older');
      insert into save_folders(save_id,folder_id) values ('0001','older'),('0002','older');
      update saves set deleted_at=1 where id='0002';
    `);
    const result = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      keywords: "reference",
      scope: { folderIds: ["older"] },
      limit: 10,
    });
    expect(result.ids).toEqual(["0001"]);
    expect(result.total).toBe(1);
    const trash = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      keywords: "older",
      scope: { deletedOnly: true },
      limit: 10,
    });
    expect(trash.ids).toEqual(["0002"]);
  });
  it("returns each member once across multiple scoped folders", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      insert into folders(id,name) values ('a','A'),('b','B'),('c','C');
      insert into save_folders(save_id,folder_id) values
        ('0000','a'),
        ('0001','b'),
        ('0001','a'),
        ('0002','c'),
        ('0003','b'),
        ('0004','c');
    `);
    const union = await queryLibraryPage(db, "library", {
      query: EMPTY_QUERY,
      sortKey: "savedAt",
      sortDir: "asc",
      scope: { folderIds: ["a", "b", "c"] },
      limit: 100,
    });
    expect(union.ids).toEqual(["0000", "0001", "0002", "0003", "0004"]);
    expect(union.total).toBe(5);
    expect(
      (
        await queryLibraryIds(db, "library", {
          query: EMPTY_QUERY,
          scope: { folderIds: ["a", "b", "c"] },
        })
      ).ids.sort(),
    ).toEqual(["0000", "0001", "0002", "0003", "0004"]);
  });
  it("excludes every ingesting save from library results", async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`
      update saves set status='ingesting', files='[{"path":"partial.jpg"}]' where id='0001';
      update saves set status='ingesting', media_type='link' where id='0002';
      update saves set status='ingesting', media_type='text' where id='0003';
    `);
    const request = {
      query: EMPTY_QUERY,
      scope: { saveIds: ["0000", "0001", "0002", "0003"] },
    };
    expect((await queryLibraryPage(db, "library", request)).ids).toEqual([
      "0000",
    ]);
    expect((await queryLibraryIds(db, "library", request)).ids).toEqual([
      "0000",
    ]);
  });
  it("pages every matching ID with stable ties, nulls last and exact totals", async () => {
    const { db, sqlite } = setup();
    sqlite.exec("update saves set rating=3 where cast(id as integer)%2=0");
    const request = {
      query: EMPTY_QUERY,
      sortKey: "rating",
      sortDir: "asc" as const,
      limit: 127,
    };
    let page = await queryLibraryPage(db, "library", request);
    const ids = [...page.ids];
    while (page.nextCursor) {
      page = await queryLibraryPage(db, "library", {
        ...request,
        cursor: page.nextCursor,
      });
      ids.push(...page.ids);
    }
    expect(new Set(ids).size).toBe(1200);
    expect(ids).toHaveLength(1200);
    expect(page.total).toBe(1200);
    expect(ids.slice(0, 600).every((id) => Number(id) % 2 === 0)).toBe(true);
    expect((await queryLibraryIds(db, "library", request)).ids).toEqual(ids);
  });
  it("rejects a cursor from another library", async () => {
    const { db } = setup();
    const first = await queryLibraryPage(db, "one", {
      query: EMPTY_QUERY,
      limit: 10,
    });
    await expect(
      queryLibraryPage(db, "two", {
        query: EMPTY_QUERY,
        cursor: first.nextCursor,
      }),
    ).rejects.toMatchObject({ code: "library_mismatch" });
    await expect(
      queryLibraryPage(db, "two", { libraryId: "one", query: EMPTY_QUERY }),
    ).rejects.toMatchObject({ code: "library_mismatch" });
  });
  it("keeps paging from the same position after writes between pages", async () => {
    const { db, sqlite } = setup();
    const request = { query: EMPTY_QUERY, limit: 10 };
    const first = await queryLibraryPage(db, "one", request);
    expect(first.ids.at(-1)).toBe("1190");
    sqlite.exec(
      "update saves set title='changed' where id='0001';insert into saves (id,source,source_id,url,title,saved_at,status,media_type) values ('new','local','new','pond:new','New',5000,'complete','text')",
    );
    const second = await queryLibraryPage(db, "one", {
      ...request,
      cursor: first.nextCursor,
    });
    expect(second.ids).toEqual(
      Array.from({ length: 10 }, (_, i) => String(1189 - i).padStart(4, "0")),
    );
    expect(second.total).toBe(1201);
  });
  it("pages through pinned saves without repeating or skipping", async () => {
    const { db } = setup();
    const pins = ["0003", "0001", "0500"];
    const request = {
      query: EMPTY_QUERY,
      sortKey: "savedAt",
      sortDir: "desc" as const,
      limit: 2,
    };
    let page = await queryLibraryPage(db, "library", request, [], pins);
    const ids = [...page.ids];
    while (page.nextCursor) {
      page = await queryLibraryPage(
        db,
        "library",
        { ...request, limit: 97, cursor: page.nextCursor },
        [],
        pins,
      );
      ids.push(...page.ids);
    }
    expect(ids.slice(0, 5)).toEqual(["0003", "0001", "0500", "1199", "1198"]);
    expect(ids).toHaveLength(1200);
    expect(new Set(ids).size).toBe(1200);
  });
  it("keeps seeded random order stable across pages and unrelated imports", async () => {
    const { db, sqlite } = setup();
    const request = {
      query: EMPTY_QUERY,
      sortKey: "random",
      sortDir: "asc" as const,
      randomSeed: "landscapes",
      limit: 127,
    };
    const first = await queryLibraryPage(db, "library", request);
    let page = first;
    const ids = [...page.ids];
    while (page.nextCursor) {
      page = await queryLibraryPage(db, "library", {
        ...request,
        cursor: page.nextCursor,
      });
      ids.push(...page.ids);
    }
    expect(new Set(ids).size).toBe(1200);
    expect((await queryLibraryIds(db, "library", request)).ids).toEqual(ids);
    const shuffled = await queryLibraryIds(db, "library", {
      ...request,
      randomSeed: "another",
    });
    expect(shuffled.ids).not.toEqual(ids);
    await expect(
      queryLibraryPage(db, "library", {
        ...request,
        randomSeed: "another",
        cursor: first.nextCursor,
      }),
    ).rejects.toMatchObject({ code: "stale_cursor" });
    sqlite.exec(
      "insert into saves (id,source,source_id,url,title,status,media_type) values ('new','local','new','pond:new','New','complete','text')",
    );
    expect(
      (await queryLibraryIds(db, "library", request)).ids.filter(
        (id) => id !== "new",
      ),
    ).toEqual(ids);
  });

  it("pages manual ranks before unordered saves and rejects stale arrangements", async () => {
    const { db } = setup();
    const order = ["0003", "0199", "0001"];
    const request = {
      query: EMPTY_QUERY,
      sortKey: "manual",
      sortDir: "asc" as const,
      limit: 2,
    };
    let page = await queryLibraryPage(db, "library", request, order);
    expect(page.ids).toEqual(["0003", "0199"]);
    await expect(
      queryLibraryPage(
        db,
        "library",
        { ...request, cursor: page.nextCursor },
        [...order].reverse(),
      ),
    ).rejects.toMatchObject({ code: "stale_cursor" });
    const ids = [...page.ids];
    while (page.nextCursor) {
      page = await queryLibraryPage(
        db,
        "library",
        { ...request, limit: 127, cursor: page.nextCursor },
        order,
      );
      ids.push(...page.ids);
    }
    expect(ids.slice(0, 4)).toEqual(["0003", "0199", "0001", "1199"]);
    expect(new Set(ids).size).toBe(1200);
    expect((await queryLibraryIds(db, "library", request, order)).ids).toEqual(
      ids,
    );
  });

  it("floats pinned ids to the front of any sort", async () => {
    const { db } = setup();
    const request = {
      query: EMPTY_QUERY,
      sortKey: "savedAt",
      sortDir: "desc" as const,
      limit: 5,
    };
    const unpinned = await queryLibraryPage(db, "library", request, [], []);
    expect(unpinned.ids[0]).toBe("1199");
    const pinned = await queryLibraryPage(
      db,
      "library",
      request,
      [],
      ["0003", "0001"],
    );
    expect(pinned.ids.slice(0, 4)).toEqual(["0003", "0001", "1199", "1198"]);
  });

  it("refreshes keyword results after imports and searchable metadata edits", async () => {
    const { db, sqlite } = setup();
    const idsFor = async (keywords: string) =>
      (
        await queryLibraryPage(db, "library", {
          query: EMPTY_QUERY,
          keywords,
        })
      ).ids;

    expect(await idsFor("newlyimported")).toEqual([]);
    sqlite
      .prepare(
        "insert into saves (id, source, source_id, url, title, saved_at, created_at, status, media_type) values ('imported', 'local', 'imported', 'pond:imported', 'newlyimported', 0, 0, 'complete', 'text')",
      )
      .run();
    expect(await idsFor("newlyimported")).toEqual(["imported"]);

    sqlite
      .prepare(
        "update saves set title=?, tags=?, notes=?, ocr_text=?, transcript=? where id='imported'",
      )
      .run(
        "renamedmarker",
        JSON.stringify(["tagmarker"]),
        "notesmarker",
        "ocrmarker",
        "transcriptmarker",
      );
    for (const keyword of [
      "renamedmarker",
      "tagmarker",
      "notesmarker",
      "ocrmarker",
      "transcriptmarker",
    ]) {
      expect(await idsFor(keyword)).toEqual(["imported"]);
    }

    sqlite
      .prepare(
        "update saves set title='ordinary', tags='[]', notes=null, ocr_text=null, transcript=null where id='imported'",
      )
      .run();
    for (const keyword of [
      "renamedmarker",
      "tagmarker",
      "notesmarker",
      "ocrmarker",
      "transcriptmarker",
    ]) {
      expect(await idsFor(keyword)).toEqual([]);
    }
  });

  it("filters by canonical source identity from site name and url", async () => {
    const { db, sqlite } = setup();
    sqlite
      .prepare("update saves set source=?, url=?, site_name=? where id=?")
      .run("twitter", "https://x.com/a/status/1", "x.com", "0001");
    sqlite
      .prepare("update saves set source=?, url=?, site_name=? where id=?")
      .run("web", "https://www.instagram.com/p/abc", "instagram.com", "0002");
    sqlite
      .prepare("update saves set source=?, url=?, site_name=? where id=?")
      .run("twitter", "https://twitter.com/b/status/2", null, "0003");
    const page = await queryLibraryPage(db, "library", {
      query: {
        combinator: "and",
        rules: [{ field: "source", operator: "eq", value: "x.com" }],
      },
      keywords: "reference",
    });
    expect(page.ids.sort()).toEqual(["0001", "0003"]);
    expect(page.total).toBe(2);
  });

  it("uses calendar midnight for Today rather than a rolling day", async () => {
    const { db, sqlite } = setup();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    sqlite
      .prepare("update saves set saved_at=? where id='0001'")
      .run(today.getTime() - 1);
    sqlite
      .prepare("update saves set saved_at=? where id='0002'")
      .run(today.getTime());
    const page = await queryLibraryPage(db, "library", {
      query: {
        combinator: "and",
        rules: [{ field: "savedAt", operator: "gte", value: "today" }],
      },
    });
    expect(page.ids).toEqual(["0002"]);
  });
});
