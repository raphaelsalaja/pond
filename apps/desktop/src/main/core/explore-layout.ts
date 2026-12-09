import { folders, saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import type Database from "better-sqlite3";
import { asc } from "drizzle-orm";
import { z } from "zod";
import {
  blurhashColor,
  exploreScope,
  placeArrivals,
} from "../../shared/explore-layout";
import type { ExploreCell, ExploreLayout } from "../../shared/explore-layout";
import type { Db } from "../db";
import { libraryQueryWhere } from "./library-query";

/**
 * Explore cells are derived index data: they never touch a Save's folder on disk. There is no foreign key to `saves`,
 * so a Library rebuild that rewrites Save rows keeps every map, and a Save that returns from the Trash keeps its cell.
 */
export function ensureExploreTables(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS explore_cells (
      scope TEXT NOT NULL,
      save_id TEXT NOT NULL,
      col INTEGER NOT NULL,
      row INTEGER NOT NULL,
      PRIMARY KEY (scope, save_id)
    ) WITHOUT ROWID;
    CREATE UNIQUE INDEX IF NOT EXISTS explore_cells_cell_idx
      ON explore_cells(scope, col, row);
  `);
}

const CellRowSchema = z.object({
  saveId: z.string(),
  col: z.number().int(),
  row: z.number().int(),
});

/**
 * Cells for these Saves, oldest first, in one transaction: Saves with a cell keep it, and the rest are placed past the
 * scope's outermost cell and stored. Returns one cell per id, in order.
 */
export function syncExploreCells(
  sqlite: Database.Database,
  scope: string,
  ids: ReadonlyArray<string>,
): Array<ExploreCell> {
  return sqlite.transaction(() => {
    const known = new Map<string, ExploreCell>();
    for (const raw of sqlite
      .prepare(
        "SELECT save_id AS saveId, col, row FROM explore_cells WHERE scope = ?",
      )
      .all(scope)) {
      const { saveId, col, row } = CellRowSchema.parse(raw);
      known.set(saveId, { col, row });
    }
    const arrivals = ids.filter((id) => !known.has(id));
    if (arrivals.length > 0) {
      const insert = sqlite.prepare(
        "INSERT INTO explore_cells (scope, save_id, col, row) VALUES (?, ?, ?, ?)",
      );
      const cells = placeArrivals(known.values(), arrivals.length);
      for (const [index, cell] of cells.entries()) {
        const id = arrivals[index] ?? "";
        insert.run(scope, id, cell.col, cell.row);
        known.set(id, cell);
      }
    }
    return ids.map((id) => known.get(id) ?? { col: 0, row: 0 });
  })();
}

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

/**
 * The Explore map for the whole Library, or for one Folder and its subfolders: the live Saves the Library grid shows for
 * that scope, each with its cell, media aspect and average colour.
 */
export async function loadExploreLayout(
  db: Db,
  folderId?: string,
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
  const cells = syncExploreCells(db.$raw, scope, ids);
  const layout: ExploreLayout = {
    scope,
    ids,
    cols: new Int32Array(ids.length),
    rows: new Int32Array(ids.length),
    aspects: new Float32Array(ids.length),
    colors: new Int32Array(ids.length),
  };
  for (const [index, row] of rows.entries()) {
    const cell = cells[index] ?? { col: 0, row: 0 };
    layout.cols[index] = cell.col;
    layout.rows[index] = cell.row;
    layout.aspects[index] =
      row.width && row.height ? row.width / row.height : 0;
    layout.colors[index] = blurhashColor(row.blurhash);
  }
  return layout;
}
