import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import {
  loadExploreFacets,
  loadExploreLayout,
  loadExploreNeighbours,
} from "./explore-layout";
import { mulberry32 } from "./explore/layout-math";
import { placeExploreLayout } from "./explore/layout-store";
import type { ExploreModels } from "./explore/layout-store";
import { loadSqliteVec, upsertVec } from "./vec-index";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const DIMS = 768;
const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

/**
 * A fixture of topics: each has a random direction in text space and another in image space, and a Save on a topic is
 * that direction plus noise. Saves on one topic are related; Saves on different topics are not.
 */
function topics(count: number, seed = 7) {
  const rng = mulberry32(seed);
  const gaussian = () =>
    Math.sqrt(-2 * Math.log(rng() || 1e-12)) * Math.cos(2 * Math.PI * rng());
  const direction = () => Array.from({ length: DIMS }, gaussian);
  const centres = Array.from({ length: count }, () => ({
    text: direction(),
    clip: direction(),
  }));
  return {
    vector(topic: number, kind: "text" | "clip") {
      const centre = centres[topic]?.[kind] ?? [];
      return centre.map((value) => value + gaussian());
    },
  };
}
type Topics = ReturnType<typeof topics>;

function library() {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, loadSqliteVec);
  const insert = raw.prepare(
    "INSERT INTO saves (id, source, source_id, url, status, saved_at, width, height, blurhash) VALUES (?, 'local', ?, '', 'complete', ?, ?, ?, ?)",
  );
  const embedText = raw.prepare(
    "UPDATE saves SET embedding = '[0]', embedding_model = ? WHERE id = ?",
  );
  const embedClip = raw.prepare(
    "UPDATE saves SET clip_embedding = '[0]', clip_model = ? WHERE id = ?",
  );
  let clock = 1000;
  return {
    raw,
    db: wrapSqlite(raw),
    add(
      ids: Array<string>,
      media: { width?: number; height?: number; blurhash?: string } = {},
    ) {
      raw.transaction(() => {
        for (const id of ids) {
          insert.run(
            id,
            id,
            clock++,
            media.width ?? null,
            media.height ?? null,
            media.blurhash ?? null,
          );
        }
      })();
    },
    /** Gives a Save its text and image vectors, as the embedding pipeline does, under the given model names. */
    embed(
      id: string,
      vectors: { text?: Array<number>; clip?: Array<number> },
      models: ExploreModels = {
        text: textEmbeddingVersion(),
        clip: mediaEmbeddingVersion(),
      },
    ) {
      if (vectors.text) {
        upsertVec(raw, "text", id, vectors.text);
        embedText.run(models.text, id);
      }
      if (vectors.clip) {
        upsertVec(raw, "clip", id, vectors.clip);
        embedClip.run(models.clip, id);
      }
    },
    trash(id: string) {
      raw.prepare("UPDATE saves SET deleted_at = 1 WHERE id = ?").run(id);
    },
    restore(id: string) {
      raw.prepare("UPDATE saves SET deleted_at = NULL WHERE id = ?").run(id);
    },
    folder(id: string, parentId: string | null, saveIds: Array<string>) {
      raw
        .prepare("INSERT INTO folders (id, parent_id, name) VALUES (?, ?, ?)")
        .run(id, parentId, id);
      for (const saveId of saveIds) {
        raw
          .prepare(
            "INSERT INTO save_folders (save_id, folder_id) VALUES (?, ?)",
          )
          .run(saveId, id);
      }
    },
  };
}
type Library = ReturnType<typeof library>;

const ids = (count: number, prefix = "save") =>
  Array.from(
    { length: count },
    (_, index) => `${prefix}-${String(index).padStart(5, "0")}`,
  );

type Cell = [number, number];
const cellsOf = (layout: {
  ids: Array<string>;
  cols: Int32Array;
  rows: Int32Array;
}) =>
  new Map<string, Cell>(
    layout.ids.map((id, index) => [
      id,
      [layout.cols[index] ?? 0, layout.rows[index] ?? 0],
    ]),
  );
const without = (cells: Map<string, Cell>, id: string) =>
  [...cells].filter(([other]) => other !== id);
const key = ([col, row]: Cell) => `${col},${row}`;
const distance = (a: Cell, b: Cell) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ring = ([col, row]: Cell) => Math.max(Math.abs(col), Math.abs(row));

/** Saves on `count` topics, `perTopic` each, embedded in both kinds; returns each Save's topic. */
function seed(
  lib: Library,
  fixture: Topics,
  count: number,
  perTopic: number,
  prefix = "save",
  models?: ExploreModels,
) {
  const topicOf = new Map<string, number>();
  const all = ids(count * perTopic, prefix);
  lib.add(all);
  lib.raw.transaction(() => {
    for (const [index, id] of all.entries()) {
      const topic = index % count;
      topicOf.set(id, topic);
      lib.embed(
        id,
        {
          text: fixture.vector(topic, "text"),
          clip: fixture.vector(topic, "clip"),
        },
        models,
      );
    }
  })();
  return topicOf;
}

/** The id of the card nearest `cell` among `cards`, skipping `self`. */
function nearestCard(
  cell: Cell,
  cards: ReadonlyArray<[string, Cell]>,
  self?: string,
): string {
  let best = "";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [id, other] of cards) {
    if (id === self) continue;
    const d = distance(cell, other);
    if (d < bestDistance) {
      bestDistance = d;
      best = id;
    }
  }
  return best;
}

/** Share of Saves whose nearest card on the map is on the same topic. */
function neighbourAgreement(
  cells: Map<string, Cell>,
  topicOf: Map<string, number>,
): number {
  const cards = [...cells].filter(([id]) => topicOf.has(id));
  const same = cards.filter(
    ([id, cell]) =>
      topicOf.get(nearestCard(cell, cards, id)) === topicOf.get(id),
  ).length;
  return same / cards.length;
}

function meanDistances(cells: Map<string, Cell>, topicOf: Map<string, number>) {
  const sums = { related: [0, 0], unrelated: [0, 0] };
  const cards = [...cells].filter(([id]) => topicOf.has(id));
  for (const [a, cellA] of cards) {
    for (const [b, cellB] of cards) {
      if (a >= b) continue;
      const bucket =
        topicOf.get(a) === topicOf.get(b) ? sums.related : sums.unrelated;
      bucket[0] = (bucket[0] ?? 0) + distance(cellA, cellB);
      bucket[1] = (bucket[1] ?? 0) + 1;
    }
  }
  return {
    related: (sums.related[0] ?? 0) / (sums.related[1] ?? 1),
    unrelated: (sums.unrelated[0] ?? 0) / (sums.unrelated[1] ?? 1),
  };
}

const StoredSchema = z.array(
  z.object({ id: z.string(), col: z.number(), row: z.number() }),
);
function storedCells(raw: Database.Database, models: ExploreModels) {
  const rows = StoredSchema.parse(
    raw
      .prepare(
        "SELECT save_id AS id, col, row FROM explore_positions WHERE scope = 'library' AND version LIKE ?",
      )
      .all(`%|${models.text}|${models.clip}`),
  );
  return new Map<string, Cell>(rows.map((row) => [row.id, [row.col, row.row]]));
}

describe.skipIf(!nativeAvailable())("Explore semantic layout", () => {
  it("puts related Saves closer together than unrelated ones", async () => {
    const lib = library();
    const topicOf = seed(lib, topics(6), 6, 40);
    const cells = cellsOf(await loadExploreLayout(lib.db));
    expect(new Set([...cells.values()].map(key)).size).toBe(240);
    const { related, unrelated } = meanDistances(cells, topicOf);
    expect(related * 2.5).toBeLessThan(unrelated);
    expect(neighbourAgreement(cells, topicOf)).toBeGreaterThan(0.95);
  });

  it("reads a stored map back without laying it out again", async () => {
    const lib = library();
    seed(lib, topics(4), 4, 10);
    let runs = 0;
    const counting = () => {
      runs++;
      return Promise.reject(new Error("the stored map should be enough"));
    };
    const first = await loadExploreLayout(lib.db);
    const again = await loadExploreLayout(lib.db, undefined, {
      place: counting,
    });
    expect(runs).toBe(0);
    expect(again).toEqual(first);
    expect(first.waiting).toBe(0);
    expect(first.version).toContain(textEmbeddingVersion());
  });

  it("answers at once with a stand-in while a first map is laid out, then with the map", async () => {
    const lib = library();
    seed(lib, topics(4), 4, 10);
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    let runs = 0;
    const deferred = async (
      request: Parameters<typeof placeExploreLayout>[1],
    ) => {
      runs++;
      await gate;
      return placeExploreLayout(lib.raw, request);
    };
    const quick = await loadExploreLayout(lib.db, undefined, {
      place: deferred,
      quick: true,
    });
    expect(quick.arranging).toBe(true);
    expect(quick.waiting).toBe(40);
    expect(new Set([...cellsOf(quick).values()].map(key)).size).toBe(40);
    /** Asking again while it runs neither starts a second run nor blocks. */
    const again = await loadExploreLayout(lib.db, undefined, {
      place: deferred,
      quick: true,
    });
    expect(again.arranging).toBe(true);
    expect(runs).toBe(1);

    const settled = loadExploreLayout(lib.db, undefined, { place: deferred });
    release();
    const map = await settled;
    expect(runs).toBe(1);
    expect(map.arranging).toBe(false);
    expect(map.waiting).toBe(0);
    expect(
      await loadExploreLayout(lib.db, undefined, {
        place: deferred,
        quick: true,
      }),
    ).toEqual(map);
  });

  it("answers a quick open at once with the stored map while arrivals re-place behind it", async () => {
    const lib = library();
    const fixture = topics(4);
    seed(lib, fixture, 4, 10);
    const settled = await loadExploreLayout(lib.db);
    expect(settled.placing).toBe(false);

    /** Saves arrive after the map settled, so the next read has placement work to do. */
    seed(lib, fixture, 4, 2, "later");
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    let runs = 0;
    const deferred = async (
      request: Parameters<typeof placeExploreLayout>[1],
    ) => {
      runs++;
      await gate;
      return placeExploreLayout(lib.raw, request);
    };
    /** Answers before the run finishes: were the gate still held, a blocking answer could never return here. */
    const quick = await loadExploreLayout(lib.db, undefined, {
      place: deferred,
      quick: true,
    });
    expect(runs).toBe(1);
    expect(quick.arranging).toBe(false);
    expect(quick.placing).toBe(true);
    /** The cards already on the map keep their real cells; the eight arrivals stand in, uniquely. */
    const before = cellsOf(settled);
    const provisional = cellsOf(quick);
    for (const [id, cell] of before) expect(provisional.get(id)).toEqual(cell);
    expect(provisional.size).toBe(48);
    expect(new Set([...provisional.values()].map(key)).size).toBe(48);

    const correction = loadExploreLayout(lib.db, undefined, {
      place: deferred,
    });
    release();
    const map = await correction;
    /** The second read waited for the run already going rather than starting another. */
    expect(runs).toBe(1);
    expect(map.arranging).toBe(false);
    expect(map.placing).toBe(false);
    const afterCells = cellsOf(map);
    for (const [id, cell] of before) expect(afterCells.get(id)).toEqual(cell);
  });

  it("reads a settled map back quick without placing anything", async () => {
    const lib = library();
    seed(lib, topics(4), 4, 10);
    const first = await loadExploreLayout(lib.db);
    let runs = 0;
    const counting = () => {
      runs++;
      return Promise.reject(new Error("the stored map should be enough"));
    };
    const quick = await loadExploreLayout(lib.db, undefined, {
      place: counting,
      quick: true,
    });
    expect(runs).toBe(0);
    expect(quick.arranging).toBe(false);
    expect(quick.placing).toBe(false);
    expect(quick).toEqual(first);
  });

  it("places new Saves beside their neighbours without moving any card already on the map", async () => {
    const lib = library();
    const fixture = topics(8);
    const topicOf = seed(lib, fixture, 8, 60);
    const before = cellsOf(await loadExploreLayout(lib.db));
    const later = seed(lib, fixture, 8, 5, "later");
    const after = cellsOf(await loadExploreLayout(lib.db));
    for (const [id, cell] of before) expect(after.get(id)).toEqual(cell);
    expect(new Set([...after.values()].map(key)).size).toBe(after.size);
    /** Each newcomer's nearest old card is on its topic. */
    const old = [...before];
    const agree = [...later].filter(
      ([id, topic]) =>
        topicOf.get(nearestCard(after.get(id) ?? [0, 0], old)) === topic,
    ).length;
    expect(agree / later.size).toBeGreaterThan(0.95);
  });

  it("names a Save's neighbours from its own topic, closest first", async () => {
    const lib = library();
    const topicOf = seed(lib, topics(6), 6, 30);
    await loadExploreLayout(lib.db);
    for (const [id, topic] of [...topicOf].slice(0, 12)) {
      const near = loadExploreNeighbours(lib.db, id, { count: 10 });
      expect(near).toHaveLength(10);
      expect(near).not.toContain(id);
      const same = near.filter((other) => topicOf.get(other) === topic);
      expect(same.length).toBeGreaterThanOrEqual(9);
    }
  });

  it("finds neighbours among Saves that arrived after the map was cached", async () => {
    const lib = library();
    const fixture = topics(4);
    const topicOf = seed(lib, fixture, 4, 20);
    await loadExploreLayout(lib.db);
    const [first] = [...topicOf.keys()];
    loadExploreNeighbours(lib.db, first ?? "");
    const later = seed(lib, fixture, 4, 3, "later");
    await loadExploreLayout(lib.db);
    const [arrival, topic] = [...later][0] ?? ["", -1];
    const near = loadExploreNeighbours(lib.db, arrival, { count: 5 });
    expect(near).toHaveLength(5);
    expect(
      near.every((other) => (topicOf.get(other) ?? later.get(other)) === topic),
    ).toBe(true);
  });

  it("tells Explore each Save's month, source, author and kind, as the Library's filters see them", async () => {
    const lib = library();
    lib.add(["photo", "page", "shop", "clip", "loose"]);
    lib.trash("loose");
    const set = lib.raw.prepare(
      "UPDATE saves SET source = ?, author = ?, media_type = ?, raw_json = ?, saved_at = ? WHERE id = ?",
    );
    set.run(
      "local",
      "Ada Lovelace",
      "image",
      null,
      Date.UTC(2026, 2, 4),
      "photo",
    );
    set.run("web", "ada lovelace ", null, null, Date.UTC(2026, 3, 1), "page");
    set.run(
      "web",
      null,
      null,
      JSON.stringify({ capture: { extras: { product: true } } }),
      0,
      "shop",
    );
    set.run("x", "Grace Hopper", "video", null, 0, "clip");
    await loadExploreLayout(lib.db);
    const facets = loadExploreFacets(lib.db);
    expect(facets.ids.toSorted()).toEqual(["clip", "page", "photo", "shop"]);
    const of = (id: string) => {
      const i = facets.ids.indexOf(id);
      const label = (f: typeof facets.kind) => f.labels[f.of[i] ?? -1] ?? null;
      return {
        savedAt: facets.savedAt[i],
        source: label(facets.source),
        author: label(facets.author),
        kind: label(facets.kind),
      };
    };
    expect(of("photo")).toEqual({
      savedAt: Date.UTC(2026, 2, 4),
      source: "local",
      author: "Ada Lovelace",
      kind: "image",
    });
    expect(of("page")).toMatchObject({
      source: "web",
      author: "Ada Lovelace",
      kind: "link",
    });
    expect(of("shop")).toMatchObject({ author: null, kind: "product" });
    expect(of("clip")).toMatchObject({
      source: "x",
      author: "Grace Hopper",
      kind: "video",
    });
  });

  it("has no neighbourhood for a Save still waiting for its vector", async () => {
    const lib = library();
    seed(lib, topics(4), 4, 10);
    lib.add(ids(1, "bare"));
    await loadExploreLayout(lib.db);
    expect(loadExploreNeighbours(lib.db, ids(1, "bare")[0] ?? "")).toEqual([]);
  });

  /** 5,000, as #1129 settled, keeps this well inside the default timeout on CI; `bench:explore` checks 100,000. */
  it("never moves any of 5,000 cards when Saves arrive", async () => {
    const lib = library();
    lib.add(ids(5000));
    const before = cellsOf(await loadExploreLayout(lib.db));
    lib.add(ids(250, "later"));
    const after = cellsOf(await loadExploreLayout(lib.db));
    expect([...after].slice(0, 5000)).toEqual([...before]);
    const taken = new Set([...before.values()].map(key));
    const arrived = ids(250, "later").map((id) => key(after.get(id) ?? [0, 0]));
    expect(arrived.filter((cell) => taken.has(cell))).toEqual([]);
    expect(new Set([...after.values()].map(key)).size).toBe(5250);
  });

  it("keeps unembedded Saves in a ring around the map and moves each in once its vector arrives", async () => {
    const lib = library();
    const fixture = topics(4);
    const topicOf = seed(lib, fixture, 4, 30);
    lib.add(["waiting-a", "waiting-b"]);
    const first = await loadExploreLayout(lib.db);
    expect(first.waiting).toBe(2);
    const before = cellsOf(first);
    const placed = [...before].filter(([id]) => topicOf.has(id));
    const mapRadius = Math.max(...placed.map(([, cell]) => ring(cell)));
    for (const id of ["waiting-a", "waiting-b"]) {
      expect(ring(before.get(id) ?? [0, 0])).toBeGreaterThan(mapRadius);
    }

    lib.embed("waiting-a", {
      text: fixture.vector(2, "text"),
      clip: fixture.vector(2, "clip"),
    });
    const second = await loadExploreLayout(lib.db);
    expect(second.waiting).toBe(1);
    const after = cellsOf(second);
    const moved = after.get("waiting-a") ?? [0, 0];
    expect(without(after, "waiting-a")).toEqual(without(before, "waiting-a"));
    expect(ring(moved)).toBeLessThanOrEqual(mapRadius + 1);
    expect(topicOf.get(nearestCard(moved, placed))).toBe(2);
    /** Once placed, it stays. */
    expect(cellsOf(await loadExploreLayout(lib.db)).get("waiting-a")).toEqual(
      moved,
    );
  });

  it("draws the map when a waiting Save has a vector stored without a model name", async () => {
    const lib = library();
    seed(lib, topics(4), 4, 30);
    lib.add(["unnamed"]);
    await loadExploreLayout(lib.db);
    lib.raw
      .prepare(
        "UPDATE saves SET embedding = '[0]', embedding_model = NULL WHERE id = ?",
      )
      .run("unnamed");
    const again = await loadExploreLayout(lib.db);
    expect(again.ids).toContain("unnamed");
    expect(again.waiting).toBe(1);
  });

  it("lays out again on a new embedding model, aligned to where neighbourhoods were", () => {
    const lib = library();
    const fixture = topics(6, 11);
    const modelsA = { text: "text-a", clip: "clip-a" };
    const modelsB = { text: "text-b", clip: "clip-b" };
    const topicOf = seed(lib, fixture, 6, 40, "save", modelsA);
    const all = [...topicOf.keys()];
    const first = placeExploreLayout(lib.raw, {
      scope: "library",
      models: modelsA,
      ids: all,
    });
    expect(first.full).toBe(true);
    const old = storedCells(lib.raw, modelsA);

    /** The new model sees the same topics through another basis: dimensions shuffled, signs flipped, fresh noise. */
    const rng = mulberry32(3);
    const order = Array.from({ length: DIMS }, (_, index) => index).sort(
      () => rng() - 0.5,
    );
    const flip = order.map(() => (rng() < 0.5 ? -1 : 1));
    const remap = (vector: Array<number>) =>
      order.map((from, to) => (vector[from] ?? 0) * (flip[to] ?? 1));
    lib.raw.transaction(() => {
      for (const [id, topic] of topicOf) {
        lib.embed(
          id,
          {
            text: remap(fixture.vector(topic, "text")),
            clip: remap(fixture.vector(topic, "clip")),
          },
          modelsB,
        );
      }
    })();
    const second = placeExploreLayout(lib.raw, {
      scope: "library",
      models: modelsB,
      ids: all,
    });
    expect(second.full).toBe(true);
    expect(second.aligned).toBe(all.length);
    const next = storedCells(lib.raw, modelsB);
    expect(next.size).toBe(all.length);
    expect(storedCells(lib.raw, modelsA).size).toBe(0);

    /** Each topic's centre lands near where it was, within a fraction of the map's size. */
    const centre = (cells: Map<string, Cell>, topic: number): Cell => {
      const members = [...cells].filter(([id]) => topicOf.get(id) === topic);
      return [
        members.reduce((sum, [, [col]]) => sum + col, 0) / members.length,
        members.reduce((sum, [, [, row]]) => sum + row, 0) / members.length,
      ];
    };
    const size = Math.max(...[...old.values()].map(ring));
    for (let topic = 0; topic < 6; topic++) {
      expect(distance(centre(old, topic), centre(next, topic))).toBeLessThan(
        size * 0.35,
      );
    }
    expect(neighbourAgreement(next, topicOf)).toBeGreaterThan(0.95);
  });

  it("keeps a trashed Save's cell empty and gives it back on restore", async () => {
    const lib = library();
    seed(lib, topics(3), 3, 12);
    const before = cellsOf(await loadExploreLayout(lib.db));
    lib.trash("save-00003");
    const trashed = await loadExploreLayout(lib.db);
    expect(trashed.ids).not.toContain("save-00003");
    lib.add(["newcomer"]);
    const withNewcomer = cellsOf(await loadExploreLayout(lib.db));
    expect(withNewcomer.get("newcomer")).not.toEqual(before.get("save-00003"));
    lib.restore("save-00003");
    const restored = cellsOf(await loadExploreLayout(lib.db));
    for (const [id, cell] of before) expect(restored.get(id)).toEqual(cell);
  });

  it("keeps one map per Folder, covering its subfolders, apart from the Library's", async () => {
    const lib = library();
    lib.add(ids(10));
    lib.folder("refs", null, ["save-00002", "save-00005"]);
    lib.folder("type", "refs", ["save-00007"]);
    lib.folder("other", null, ["save-00001"]);
    const whole = await loadExploreLayout(lib.db);
    const folder = await loadExploreLayout(lib.db, "refs");
    expect(folder.scope).toBe("folder:refs");
    expect(folder.ids).toEqual(["save-00002", "save-00005", "save-00007"]);
    expect(new Set([...cellsOf(folder).values()].map(key)).size).toBe(3);
    expect(await loadExploreLayout(lib.db)).toEqual(whole);
  });

  it("sends each Save's media aspect and blurhash colour", async () => {
    const lib = library();
    lib.add(["wide"], {
      width: 1600,
      height: 900,
      blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
    });
    lib.add(["plain"]);
    const layout = await loadExploreLayout(lib.db);
    expect([...layout.aspects]).toEqual([Math.fround(1600 / 900), 0]);
    expect([...layout.colors]).toEqual([0x97_96_95, -1]);
  });
});
