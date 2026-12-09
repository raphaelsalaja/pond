import { folders, saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import type Database from "better-sqlite3";
import { asc } from "drizzle-orm";
import { z } from "zod";
import {
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import { blurhashColor, exploreScope } from "../../shared/explore-layout";
import type { ExploreLayout } from "../../shared/explore-layout";
import type { Db } from "../db";
import type { ExploreWorkerRequest } from "./explore/contract";
import {
  exploreLayoutVersion,
  MIN_LAYOUT,
  placeExploreLayout,
} from "./explore/layout-store";
import type { PlaceResult } from "./explore/layout-store";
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

/** Where every Save of the scope sits on the stored map, and which of them wait in the ring with a vector now ready. */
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
                  (s.embedding IS NOT NULL AND s.embedding_model = ?) OR
                  (s.clip_embedding IS NOT NULL AND s.clip_model = ?))) AS ready
           FROM explore_positions p LEFT JOIN saves s ON s.id = p.save_id
          WHERE p.scope = ? AND p.version = ?`,
      )
      .all(models.text, models.clip, scope, version),
  );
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
  place?: ExplorePlacer,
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
  if (arrivals || (hasLayout ? ready > 0 : ready >= MIN_LAYOUT)) {
    const request = { dbPath: sqlite.name, scope, models, ids };
    /** Without a worker (tests, scripts) the placement runs here, on this connection. */
    if (place) await place(request);
    else placeExploreLayout(sqlite, request);
    stored = readStored(sqlite, scope, version, models);
  }

  const cells = new Map(stored.map((row) => [row.id, row]));
  const layout: ExploreLayout = {
    scope,
    version,
    ids,
    cols: new Int32Array(ids.length),
    rows: new Int32Array(ids.length),
    aspects: new Float32Array(ids.length),
    colors: new Int32Array(ids.length),
    waiting: 0,
  };
  for (const [index, row] of rows.entries()) {
    const cell = cells.get(row.id);
    layout.cols[index] = cell?.col ?? 0;
    layout.rows[index] = cell?.row ?? 0;
    if (!cell || cell.waiting === 1) layout.waiting++;
    layout.aspects[index] =
      row.width && row.height ? row.width / row.height : 0;
    layout.colors[index] = blurhashColor(row.blurhash);
  }
  return layout;
}
