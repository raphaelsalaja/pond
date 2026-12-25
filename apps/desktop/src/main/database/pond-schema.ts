import { sourceIdentity } from "@pond/schema/domain";
import { colorNear, encodedColorNear } from "@pond/schema/filters/color";
import { fileExtension } from "@pond/schema/filters/fields";
import type Database from "better-sqlite3";
import { z } from "zod";
import { seededOrderKey } from "../../shared/order-key";
import { ensureAssetIndex } from "../core/duplicates/asset-index";
import { ensureExcerptTables } from "../core/excerpts/excerpt-index";
import { ensureExploreTables } from "../core/explore/layout-store";
import { ensureMemoryTables } from "../core/memory/memory-index";
import { ensureSaveRelations } from "../core/relations/save-relations";
import { ensureRuleTables } from "../core/rules/ledger";
import { ensureSyncActionsRing } from "../core/sync-actions-ring";
import { ensureTagsBundleState } from "../core/tags-bundle";
import {
  ensureVecDeleteTrigger,
  ensureVecTables,
  loadSqliteVec,
} from "../core/vec-index";
import { manualOrderRank } from "../lib/folder-order";
import { migratePond } from "./migrations";

const EncodedPalette = z.array(z.string());

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return Number.isFinite(value);
}

/**
 * Functions the Library's SQL calls.
 * @remarks SQLite runs them for every row it visits, on the main thread. Building one Zod schema per call froze a large Library for most of a second.
 */
export function registerPondFunctions(sqlite: Database.Database): void {
  sqlite.function(
    "pond_source_identity",
    { deterministic: true },
    (siteName, source, url) =>
      sourceIdentity({
        siteName: isText(siteName) ? siteName : null,
        source: isText(source) ? source : null,
        url: isText(url) ? url : null,
      }),
  );
  sqlite.function(
    "pond_color_near",
    { deterministic: true },
    (palette, hex, tolerance) => {
      if (!isText(palette) || !isText(hex) || !isFiniteNumber(tolerance)) {
        return 0;
      }
      try {
        const near =
          encodedColorNear(hex, palette, tolerance) ??
          colorNear(hex, EncodedPalette.parse(JSON.parse(palette)), tolerance);
        return near ? 1 : 0;
      } catch {
        return 0;
      }
    },
  );
  sqlite.function("pond_file_extension", { deterministic: true }, (path) =>
    isText(path) ? fileExtension(path) : null,
  );
  sqlite.function("pond_order_key", { deterministic: true }, (id, seed) =>
    isText(id) && isText(seed) ? seededOrderKey(id, seed) : 0,
  );
  sqlite.function("pond_manual_rank", { deterministic: true }, (key, id) =>
    isText(key) && isText(id) ? manualOrderRank(key, id) : null,
  );
}

export function initializePondSchema(
  sqlite: Database.Database,
  loadVectorExtension = loadSqliteVec,
): boolean {
  registerPondFunctions(sqlite);
  const vectorEnabled = loadVectorExtension(sqlite);
  if (vectorEnabled) ensureVecTables(sqlite);
  migratePond(sqlite);
  ensureSyncActionsRing(sqlite);
  ensureAssetIndex(sqlite);
  ensureSaveRelations(sqlite);
  ensureRuleTables(sqlite);
  ensureMemoryTables(sqlite);
  ensureExcerptTables(sqlite);
  ensureExploreTables(sqlite);
  ensureTagsBundleState(sqlite);
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS mutation_commits (batch_id TEXT PRIMARY KEY)",
  );
  if (vectorEnabled) ensureVecDeleteTrigger(sqlite);
  return vectorEnabled;
}
