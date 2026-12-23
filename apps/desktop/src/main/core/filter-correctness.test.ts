import {
  buildWhere,
  colorNear,
  matches,
  queryIsFullySqlSupported,
} from "@pond/schema/filters";
import type { Query, SaveLike } from "@pond/schema/filters";
import Database from "better-sqlite3";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mulberry32 } from "./explore/layout-math";
import { compileKeywordWhere } from "./keyword-query";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const examples: Array<SaveLike> = [
  {
    id: "cat",
    source: "local",
    url: "",
    title: "Black cat food",
    tags: ["Design", "blue"],
    folderIds: ["FolderA"],
    width: 2100,
    height: 900,
    sensitiveScore: 0.91,
    dominantColors: ["#0000ff"],
  },
  {
    id: "dog",
    source: "local",
    url: "",
    title: "Black dog store",
    tags: ["design", "blue", "extra"],
    folderIds: ["FolderA", "FolderB"],
    width: 1600,
    height: 900,
    sensitiveScore: 0.55,
    favorite: true,
  },
  {
    id: "none",
    source: "local",
    url: "",
    title: null,
    tags: [],
    folderIds: [],
    width: null,
    height: null,
  },
];

const webExamples: Array<SaveLike> = [
  {
    id: "shop",
    source: "web",
    url: "https://example.com/records/kind-of-blue",
    title: "Kind of Blue",
    tags: [],
    folderIds: [],
    mediaType: "link",
    rawJson: {
      capture: {
        id: "shop",
        source: "web",
        url: "https://example.com/records/kind-of-blue",
        media: [],
        extras: { product: true },
      },
      extractorId: "web-page",
      extractedAt: "2026-10-27T00:00:00.000Z",
    },
  },
  {
    id: "site",
    source: "web",
    url: "https://example.com",
    title: "Example",
    tags: [],
    folderIds: [],
    mediaType: "link",
  },
];

function splitExample(
  id: string,
  sourceId: string,
  media: Array<number>,
): SaveLike {
  return {
    id,
    source: "instagram",
    url: "",
    tags: [],
    folderIds: [],
    rawJson: {
      capture: { id, source: "instagram", url: "", media: [] },
      extractorId: "instagram",
      extractedAt: "2026-10-27T00:00:00.000Z",
      split: { sourceId, media },
    },
  };
}

/** The in-memory engine's answer, which the SQL compiler must agree with. */
function matchingIds(query: Query, rows: Array<SaveLike>): Array<string> {
  const ids: Array<string> = [];
  for (const save of rows) {
    if (matches(query, save)) {
      ids.push(save.id);
    }
  }
  return ids;
}

function fixture(rows: Array<SaveLike> = examples) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE saves (id TEXT, title TEXT, tags TEXT, width INTEGER, height INTEGER, dominant_colors TEXT, sensitive_score REAL, files TEXT, source TEXT, media_type TEXT, raw_json TEXT, raw_slim TEXT, favorite INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE folder_metadata (folder_id TEXT PRIMARY KEY, description TEXT);
    CREATE TABLE save_folders (save_id TEXT, folder_id TEXT);
    CREATE VIRTUAL TABLE saves_fts USING fts5(id UNINDEXED, title);
    CREATE VIRTUAL TABLE excerpts_fts USING fts5(id UNINDEXED, source_id UNINDEXED, body, comments);
    INSERT INTO excerpts_fts (id, source_id, body, comments) VALUES ('kept', 'dog', 'A passage about risograph ink.', '');`);
  db.function("pond_color_near", (palette, hex, tolerance) =>
    Number(
      colorNear(
        z.string().parse(hex),
        z.array(z.string()).parse(JSON.parse(z.string().parse(palette))),
        z.number().parse(tolerance),
      ),
    ),
  );
  db.prepare("INSERT INTO folders VALUES (?, ?)").run("FolderA", "Folder A");
  db.prepare("INSERT INTO folders VALUES (?, ?)").run("FolderB", "Folder B");
  for (const save of rows) {
    db.prepare(
      "INSERT INTO saves VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      save.id,
      save.title,
      JSON.stringify(save.tags),
      save.width ?? null,
      save.height ?? null,
      JSON.stringify(save.dominantColors ?? []),
      save.sensitiveScore ?? null,
      "[]",
      save.source,
      save.mediaType ?? null,
      save.rawJson ? JSON.stringify(save.rawJson) : null,
      save.rawJson ? JSON.stringify(save.rawJson) : null,
      save.favorite ? 1 : 0,
    );
    db.prepare("INSERT INTO saves_fts VALUES (?, ?)").run(save.id, save.title);
    for (const folder of save.folderIds ?? []) {
      db.prepare("INSERT INTO save_folders VALUES (?, ?)").run(save.id, folder);
    }
  }
  return db;
}

describe.skipIf(!nativeSqliteAvailable())("filter engine parity", () => {
  const queries: Array<Query> = [
    {
      combinator: "and",
      not: true,
      rules: [{ field: "title", operator: "contains", value: "cat" }],
    },
    {
      combinator: "or",
      not: true,
      rules: [
        { field: "title", operator: "contains", value: "cat" },
        {
          combinator: "and",
          not: true,
          rules: [
            {
              field: "tags",
              operator: "exact",
              value: ["DESIGN", "blue", "blue"],
            },
          ],
        },
      ],
    },
    { combinator: "and", not: true, rules: [] },
    {
      combinator: "and",
      rules: [
        { field: "title", operator: "contains", value: "cat", negate: true },
      ],
    },
    {
      combinator: "and",
      rules: [
        { field: "tags", operator: "exact", value: ["Design", "blue", "blue"] },
      ],
    },
    {
      combinator: "and",
      rules: [{ field: "folder", operator: "exact", value: ["foldera"] }],
    },
    {
      combinator: "and",
      rules: [{ field: "folder", operator: "none", value: ["foldera"] }],
    },
    {
      combinator: "and",
      rules: [{ field: "folder", operator: "exact", value: [] }],
    },
    {
      combinator: "and",
      rules: [{ field: "aspect", operator: "eq", value: "21:9" }],
    },
    {
      combinator: "and",
      rules: [{ field: "aspect", operator: "nin", value: ["21:9", "16:9"] }],
    },
    {
      combinator: "and",
      rules: [
        {
          field: "color",
          operator: "near",
          value: { hex: "#0000ff", tolerance: 20 },
        },
      ],
    },
    {
      combinator: "and",
      rules: [
        {
          field: "sensitiveContent",
          operator: "eq",
          value: "likely-sensitive",
        },
      ],
    },
    {
      combinator: "and",
      rules: [
        {
          field: "sensitiveContent",
          operator: "eq",
          value: "not-checked",
        },
      ],
    },
    {
      combinator: "and",
      rules: [{ field: "favorite", operator: "eq", value: true }],
    },
    {
      combinator: "and",
      rules: [{ field: "favorite", operator: "eq", value: false }],
    },
  ];

  it.each(queries)("agrees with in-memory evaluation for %j", (query) => {
    const db = fixture();
    try {
      const where = buildWhere(query);
      if (!where) throw new Error("Expected a filter predicate");
      const compiled = new SQLiteSyncDialect().sqlToQuery(where);
      const rows = z
        .array(z.object({ id: z.string() }))
        .parse(
          db
            .prepare(`SELECT id FROM saves WHERE ${compiled.sql} ORDER BY id`)
            .all(...compiled.params),
        );
      expect(rows.map((row) => row.id)).toEqual(
        matchingIds(query, examples).sort(),
      );
      expect(queryIsFullySqlSupported(query)).toBe(true);
    } finally {
      db.close();
    }
  });

  it.each([
    ["product", "shop"],
    ["link", "site"],
  ])("agrees with in-memory evaluation for the %s type", (type, expected) => {
    const rows = [...examples, ...webExamples];
    const query: Query = {
      combinator: "and",
      rules: [{ field: "type", operator: "eq", value: type }],
    };
    const db = fixture(rows);
    try {
      const where = buildWhere(query);
      if (!where) {
        throw new Error("Expected a filter predicate");
      }
      const compiled = new SQLiteSyncDialect().sqlToQuery(where);
      const found = z
        .array(z.object({ id: z.string() }))
        .parse(
          db
            .prepare(`SELECT id FROM saves WHERE ${compiled.sql} ORDER BY id`)
            .all(...compiled.params),
        );
      expect(found.map((row) => row.id)).toEqual([expected]);
      expect(matchingIds(query, rows)).toEqual([expected]);
    } finally {
      db.close();
    }
  });

  it.each<["eq" | "neq", string, Array<string>]>([
    ["eq", "instagram:DAbC", ["post-a", "post-b"]],
    ["eq", "instagram:dAbC", []],
    ["eq", "x:DAbC", []],
    ["neq", "instagram:DAbC", ["cat", "dog", "none", "other"]],
  ])(
    "matches split post %s %s exactly in SQL and memory",
    (operator, value, ids) => {
      const rows = [
        ...examples,
        splitExample("post-a", "DAbC", [0]),
        splitExample("post-b", "DAbC", [1]),
        splitExample("other", "dabc", [0]),
      ];
      const query: Query = {
        combinator: "and",
        rules: [{ field: "post", operator, value }],
      };
      const db = fixture(rows);
      try {
        const where = buildWhere(query);
        if (!where) throw new Error("Expected a filter predicate");
        const compiled = new SQLiteSyncDialect().sqlToQuery(where);
        const found = z
          .array(z.object({ id: z.string() }))
          .parse(
            db
              .prepare(`SELECT id FROM saves WHERE ${compiled.sql} ORDER BY id`)
              .all(...compiled.params),
          );
        expect(found.map((row) => row.id)).toEqual(ids);
        expect(
          rows
            .flatMap((save) => (matches(query, save) ? [save.id] : []))
            .sort(),
        ).toEqual(ids);
        expect(queryIsFullySqlSupported(query)).toBe(true);
      } finally {
        db.close();
      }
    },
  );

  it("evaluates keyword precedence, phrases and complements on the real index", () => {
    const db = fixture();
    const setFiles = db.prepare("UPDATE saves SET files = ? WHERE id = ?");
    /** JSON escapes the quote and the backslash, so the stored text spells this name differently. */
    setFiles.run(
      JSON.stringify([{ path: String.raw`scan.Q"1\é final` }]),
      "cat",
    );
    setFiles.run(JSON.stringify([{ path: "clip.mp4" }]), "dog");
    setFiles.run(null, "none");
    try {
      for (const [query, ids] of [
        ["(cat OR dog) black -store", ["cat"]],
        ['"cat food"', ["cat"]],
        ["-cat", ["dog", "none"]],
        ["cat OR -store", ["cat", "none"]],
        ["risograph", ["dog"]],
        ["extension:mp4", ["dog"]],
        ["-extension:mp4", ["cat", "none"]],
        [String.raw`extension:"q\"1"`, ["cat"]],
        [String.raw`extension:"q\"1\\é final"`, ["cat"]],
        ['extension:"path"', []],
        ['folder:"folder b"', ["dog"]],
        ['-folder:"folder b"', ["cat", "none"]],
      ] satisfies Array<[string, Array<string>]>) {
        const where = compileKeywordWhere(query);
        if (!where) throw new Error("Expected a keyword predicate");
        const compiled = new SQLiteSyncDialect().sqlToQuery(where);
        const rows = z
          .array(z.object({ id: z.string() }))
          .parse(
            db
              .prepare(`SELECT id FROM saves WHERE ${compiled.sql} ORDER BY id`)
              .all(...compiled.params),
          );
        expect(rows.map((row) => row.id)).toEqual(ids);
      }
    } finally {
      db.close();
    }
  });
});

/** Characters JSON escapes, LIKE treats as wildcards, or `lower()` leaves alone, among plain ones. */
const NAME_CHARACTERS = [
  ...Array.from(String.raw`aAbB12..--__%% /'""\\éÉßñ漢🐟`),
  "\t",
  "\n",
  "\u0001",
];

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

interface Condition {
  query: string;
  original: string;
}

/** The conditions as they were before the lookups were reordered, kept as the answer to match. */
function originalTerm(scope: string | null, value: string): string {
  const like = quote(`%${value.toLowerCase()}%`);
  const inFolder = (column: string) => `exists (
    select 1 from save_folders
    inner join folders on folders.id = save_folders.folder_id
    left join folder_metadata on folder_metadata.folder_id = folders.id
    where save_folders.save_id = saves.id
      and lower(coalesce(${column}, '')) like ${like})`;
  const byScope = new Map([
    ["folder", inFolder("folders.name")],
    ["folder-description", inFolder("folder_metadata.description")],
    [
      "extension",
      `exists (select 1 from json_each(saves.files)
        where lower(json_extract(value, '$.path')) like ${quote(`%.${value.toLowerCase()}%`)})`,
    ],
  ]);
  if (scope) return `(${byScope.get(scope)})`;
  const match = quote(`"${value.replaceAll('"', '""')}"`);
  return `(saves.id in (select id from saves_fts where saves_fts match ${match})
    or saves.id in (select source_id from excerpts_fts where excerpts_fts match ${match})
    or ${[...byScope.values()].join(" or ")})`;
}

function generatedKeywords(seed: number) {
  const next = mulberry32(seed);
  const below = (count: number) => Math.floor(next() * count);
  const pick = <T>(from: ReadonlyArray<T>): T => {
    const picked = from[below(from.length)];
    if (picked === undefined) throw new Error("Nothing to pick from");
    return picked;
  };
  const name = () =>
    Array.from({ length: 1 + below(9) }, () => pick(NAME_CHARACTERS)).join("");
  const names = Array.from({ length: 24 }, name);

  /** Part of a stored name most of the time, so searches find something. */
  const value = (): string => {
    const from = Array.from(next() < 0.85 ? pick(names) : name());
    const start = below(from.length);
    const part = from.slice(start, start + 1 + below(5)).join("");
    const cased = next() < 0.3 ? part.toUpperCase() : part;
    return /[\p{L}\p{N}]/u.test(cased) ? cased.trim() : value();
  };
  const condition = (depth: number): Condition => {
    const kind = depth > 0 ? next() : 1;
    if (kind < 0.3) {
      const inner = condition(depth - 1);
      return {
        query: `-(${inner.query})`,
        original: `(not ${inner.original})`,
      };
    }
    if (kind < 0.6) {
      const operator = pick(["AND", "OR"]);
      const left = condition(depth - 1);
      const right = condition(depth - 1);
      return {
        query: `(${left.query} ${operator} ${right.query})`,
        original: `(${left.original} ${operator} ${right.original})`,
      };
    }
    const scope = pick([
      "extension",
      "extension",
      "folder",
      "folder-description",
      null,
    ]);
    const text = value();
    const quoted = `"${text.replaceAll(/["\\]/g, String.raw`\$&`)}"`;
    return {
      query: scope ? `${scope}:${quoted}` : quoted,
      original: originalTerm(scope, text),
    };
  };
  return { below, condition, names, next, pick };
}

describe.skipIf(!nativeSqliteAvailable())("keyword conditions", () => {
  it.each(Array.from({ length: 30 }, (_, index) => index + 1))(
    "find what the original conditions find, for seed %i",
    (seed) => {
      const { below, condition, names, next, pick } = generatedKeywords(seed);
      const db = fixture([]);
      try {
        const addFolder = db.prepare("INSERT INTO folders VALUES (?, ?)");
        const describeFolder = db.prepare(
          "INSERT INTO folder_metadata VALUES (?, ?)",
        );
        for (let index = 0; index < 6; index += 1) {
          addFolder.run(`folder-${index}`, pick(names));
          if (next() < 0.7) {
            describeFolder.run(
              `folder-${index}`,
              next() < 0.3 ? null : pick(names),
            );
          }
        }
        const addSave = db.prepare(
          "INSERT INTO saves (id, title, files) VALUES (?, ?, ?)",
        );
        const addText = db.prepare(
          "INSERT INTO saves_fts (id, title) VALUES (?, ?)",
        );
        const addToFolder = db.prepare(
          "INSERT INTO save_folders VALUES (?, ?)",
        );
        for (let index = 0; index < 40; index += 1) {
          const id = `save-${index}`;
          const files = Array.from({ length: below(4) }, () => ({
            path: next() < 0.8 ? `f.${pick(names)}` : pick(names),
            kind: "image",
          }));
          const title = pick(names);
          addSave.run(id, title, next() < 0.15 ? null : JSON.stringify(files));
          addText.run(id, title);
          for (let link = below(3); link > 0; link -= 1) {
            addToFolder.run(id, `folder-${below(6)}`);
          }
        }

        const find = (where: string, params: ReadonlyArray<unknown> = []) =>
          db
            .prepare(`SELECT id FROM saves WHERE ${where} ORDER BY id`)
            .pluck()
            .all(...params);
        let partial = 0;
        for (let run = 0; run < 40; run += 1) {
          const { query, original } = condition(3);
          const where = compileKeywordWhere(query);
          if (!where) throw new Error("Expected a keyword predicate");
          const compiled = new SQLiteSyncDialect().sqlToQuery(where);
          const found = find(compiled.sql, compiled.params);
          expect(found, query).toEqual(find(original));
          if (found.length > 0 && found.length < 40) partial += 1;
        }
        expect(partial).toBeGreaterThan(10);
      } finally {
        db.close();
      }
    },
  );
});

it("never drops invalid conditions from Boolean groups", () => {
  const query: Query = {
    combinator: "or",
    rules: [
      { field: "title", operator: "contains", value: "cat" },
      { field: "title", operator: "near", value: "bad" },
    ],
  };
  expect(() => buildWhere(query)).toThrow("Unsupported filter");
  expect(queryIsFullySqlSupported(query)).toBe(false);
});
