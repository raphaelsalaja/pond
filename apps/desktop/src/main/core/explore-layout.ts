import { folders, saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import type Database from "better-sqlite3";
import { asc } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import {
  blurhashColor,
  exploreScope,
  spiralCell,
} from "../../shared/explore-layout";
import type { ExploreFacets, ExploreLayout } from "../../shared/explore-layout";
import type { Db } from "../db";
import type { ExploreWorkerRequest } from "./explore/contract";
import { exploreFacets } from "./explore/facets";
import {
  exploreLayoutVersion,
  MIN_LAYOUT,
  placeExploreLayout,
} from "./explore/layout-store";
import type { PlaceResult } from "./explore/layout-store";
import { exploreNeighbours, forgetNeighbours } from "./explore/neighbours";
import { libraryQueryWhere } from "./library-query";

/** Lays a scope out and stores it. Main passes the utility-process worker. */
export type ExplorePlacer = (
  request: ExploreWorkerRequest,
) => Promise<PlaceResult>;

/** The folder and every folder under it. */
function folderTree(
  rows: ReadonlyArray<{ id: string; parentId: string | null }>,
  root: string,
): Array<string> {
  const children = new Map<string, Array<string>>();
  for (const row of rows) {
    if (!row.parentId) continue;
    const list = children.get(row.parentId);
    if (list) list.push(row.id);
    else children.set(row.parentId, [row.id]);
  }
  /** A Set visits what it gains while iterating and never repeats, so a parent cycle can't loop. */
  const tree = new Set([root]);
  for (const folder of tree) {
    for (const child of children.get(folder) ?? []) tree.add(child);
  }
  return [...tree];
}

const StoredSchema = z.object({
  id: z.string(),
  col: z.number().int(),
  row: z.number().int(),
  waiting: z.number().int(),
  ready: z.number().int(),
});
const CountSchema = z.object({ n: z.number().int() });

/**
 * Where every Save of the scope sits on the stored map, and which of them wait in the ring with a vector now ready.
 * Models compare with `IS`, not `=`: a vector stored without a model name would make `=` NULL, and the row unreadable.
 */
function readStored(
  sqlite: Database.Database,
  scope: string,
  version: string,
  models: { text: string; clip: string },
) {
  return z.array(StoredSchema).parse(
    sqlite
      .prepare(
        `SELECT p.save_id AS id, p.col AS col, p.row AS row,
                (p.reduced IS NULL) AS waiting,
                (p.reduced IS NULL AND s.id IS NOT NULL AND (
                  (s.embedding IS NOT NULL AND s.embedding_model IS ?) OR
                  (s.clip_embedding IS NOT NULL AND s.clip_model IS ?))) AS ready
           FROM explore_positions p LEFT JOIN saves s ON s.id = p.save_id
          WHERE p.scope = ? AND p.version = ?`,
      )
      .all(models.text, models.clip, scope, version),
  );
}

/** Placements running per index and scope, so a second open waits for the first instead of starting another. */
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Cells for a map still being laid out: stored cells where there are any, and the rest in a square spiral around them,
 * oldest first. Nothing here is stored; the real map replaces it when the worker answers.
 */
function provisionalCells(
  ids: ReadonlyArray<string>,
  stored: ReadonlyMap<string, { col: number; row: number }>,
): Map<string, { col: number; row: number }> {
  const cells = new Map(stored);
  const taken = new Set(
    [...stored.values()].map(({ col, row }) => `${col},${row}`),
  );
  let index = 0;
  for (const id of ids) {
    if (cells.has(id)) continue;
    let cell = spiralCell(index++);
    while (taken.has(`${cell.col},${cell.row}`)) cell = spiralCell(index++);
    cells.set(id, cell);
  }
  return cells;
}

export interface ExploreLoadOptions {
  /** Main's utility-process worker; without it the placement runs here, on the same connection. */
  place?: ExplorePlacer;
  /**
   * Answer at once when the scope has no map for these models yet: Saves wait in a spiral while the map is laid out in
   * the background, and `arranging` says so. Without it the call waits for the map.
   */
  quick?: boolean;
}

/**
 * The Explore map for the whole Library, or for one Folder and its subfolders: the live Saves the Library grid shows for
 * that scope, each with its cell, media aspect and average colour. Saves are placed by meaning. Opening a scope whose map
 * is already stored only reads it; new Saves, Saves whose vector just arrived, and a new embedding model send the work to
 * `place`, which main runs in a utility process.
 */
export async function loadExploreLayout(
  db: Db,
  folderId?: string,
  { place, quick = false }: ExploreLoadOptions = {},
): Promise<ExploreLayout> {
  const scope = exploreScope(folderId);
  const folderIds = folderId
    ? folderTree(
        await db
          .select({ id: folders.id, parentId: folders.parentId })
          .from(folders),
        folderId,
      )
    : undefined;
  const rows = await db
    .select({
      id: saves.id,
      width: saves.width,
      height: saves.height,
      blurhash: saves.blurhash,
    })
    .from(saves)
    .where(
      libraryQueryWhere({
        query: EMPTY_QUERY,
        scope: folderIds ? { folderIds } : undefined,
      }),
    )
    .orderBy(asc(saves.savedAt), asc(saves.id));
  const ids = rows.map((row) => row.id);
  const models = {
    text: textEmbeddingVersion(),
    clip: mediaEmbeddingVersion(),
  };
  const version = exploreLayoutVersion(models);
  const sqlite = db.$raw;
  const key = `${sqlite.name}|${scope}`;
  const running = inFlight.get(key);
  if (running && !quick) await running.catch(() => undefined);

  let stored = readStored(sqlite, scope, version, models);
  const hasLayout =
    CountSchema.parse(
      sqlite
        .prepare(
          "SELECT count(*) AS n FROM explore_layouts WHERE scope = ? AND version = ?",
        )
        .get(scope, version),
    ).n > 0;
  const placedIds = new Set(stored.map((row) => row.id));
  const live = new Set(ids);
  const arrivals = ids.some((id) => !placedIds.has(id));
  const ready = stored.filter(
    (row) => row.ready === 1 && live.has(row.id),
  ).length;
  /** Without a map yet, a few ready vectors aren't worth a run: the worker would leave them in the ring anyway. */
  const needed = arrivals || (hasLayout ? ready > 0 : ready >= MIN_LAYOUT);
  let arranging = false;
  let placing = false;
  if (quick && (needed || running)) {
    /**
     * A first map takes seconds at 100,000 Saves, and even an incremental run costs a forked process and a fresh read
     * of every vector in the scope: answer at once with what is stored and lay out behind. Before the first map the
     * cells are a stand-in spiral; after it they are the real cells as they were, with unplaced Saves standing in.
     */
    if (hasLayout) placing = true;
    else arranging = true;
    if (!running) {
      const request = { dbPath: sqlite.name, scope, models, ids };
      const work = (
        place
          ? place(request)
          : Promise.resolve(placeExploreLayout(sqlite, request))
      ).finally(() => {
        if (inFlight.get(key) === work) inFlight.delete(key);
        forgetNeighbours(sqlite.name, scope);
      });
      inFlight.set(key, work);
      work.catch((cause: unknown) => {
        log.warn(`[pond explore] couldn't lay out ${scope}`, cause);
      });
    }
  } else if (needed) {
    const request = { dbPath: sqlite.name, scope, models, ids };
    /** Without a worker (tests, scripts) the placement runs here, on this connection. */
    const work = place
      ? place(request)
      : Promise.resolve(placeExploreLayout(sqlite, request));
    inFlight.set(key, work);
    try {
      await work;
    } finally {
      if (inFlight.get(key) === work) inFlight.delete(key);
      forgetNeighbours(sqlite.name, scope);
    }
    stored = readStored(sqlite, scope, version, models);
  }

  /** The stored read is final by here: placements above re-read it, so this is who truly has a position row. */
  const positioned = new Set(stored.map((row) => row.id));
  const cells =
    arranging || placing
      ? provisionalCells(ids, new Map(stored.map((row) => [row.id, row])))
      : new Map(stored.map((row) => [row.id, row]));
  const waitingIds = new Set(
    stored.filter((row) => row.waiting === 1).map((row) => row.id),
  );
  const layout: ExploreLayout = {
    scope,
    version,
    ids,
    cols: new Int32Array(ids.length),
    rows: new Int32Array(ids.length),
    aspects: new Float32Array(ids.length),
    colors: new Int32Array(ids.length),
    waiting: 0,
    arranging,
    placing,
  };
  for (const [index, row] of rows.entries()) {
    const cell = cells.get(row.id);
    layout.cols[index] = cell?.col ?? 0;
    layout.rows[index] = cell?.row ?? 0;
    if (arranging || !cell || !positioned.has(row.id) || waitingIds.has(row.id))
      layout.waiting++;
    layout.aspects[index] =
      row.width && row.height ? row.width / row.height : 0;
    layout.colors[index] = blurhashColor(row.blurhash);
  }
  return layout;
}

/** How many neighbours a focused card lights up on the map. */
const NEIGHBOURS = 12;

/**
 * The Saves nearest in meaning to one Save on a scope's map, closest first. They come from the reduced vectors the map
 * was placed with, so a neighbourhood agrees with the map and costs no embedding reads.
 */
export function loadExploreNeighbours(
  db: Db,
  saveId: string,
  { folderId, count = NEIGHBOURS }: { folderId?: string; count?: number } = {},
): Array<string> {
  const version = exploreLayoutVersion({
    text: textEmbeddingVersion(),
    clip: mediaEmbeddingVersion(),
  });
  return exploreNeighbours(
    db.$raw,
    exploreScope(folderId),
    version,
    saveId,
    count,
  );
}

/** What every Save on a scope's current map can be gathered and filtered by in Explore. */
export function loadExploreFacets(
  db: Db,
  { folderId }: { folderId?: string } = {},
): ExploreFacets {
  const version = exploreLayoutVersion({
    text: textEmbeddingVersion(),
    clip: mediaEmbeddingVersion(),
  });
  return exploreFacets(db, exploreScope(folderId), version);
}
