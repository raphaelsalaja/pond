import type Database from "better-sqlite3";
import type { DuplicateScan } from "../../../shared/duplicate-contracts";
import { mediaEmbeddingVersion } from "../../../shared/embeddings";
import {
  recordDuplicatePairs,
  separateRelations,
  syncSeparateRelations,
} from "../relations/save-relations";
import { knnVec } from "../vec-index";
import { matchLibrary } from "./engine";
import { fingerprintIndexStatus, loadFingerprints } from "./fingerprints";
import { loadLibrarySaves, readClipIndex } from "./library";
import { SEMANTIC_DISTANCE } from "./matchers/semantic";
import type { NeighborStore } from "./matchers/semantic";
import type { ClassifyUrl } from "./matchers/source";
import { createNearVectors } from "./near-vectors";

export { rebuildAssetIndex } from "./asset-index";
export { fingerprintIndexStatus } from "./fingerprints";

export interface ScanOptions {
  ids?: ReadonlyArray<string>;
  classifyUrl: ClassifyUrl;
  semantic?: boolean;
}

/** Scans with the Keep Separate pairs in `save_relations`, and keeps the pairs found there. */
export function scanDuplicatesIn(
  sqlite: Database.Database,
  options: ScanOptions,
): DuplicateScan {
  const model = options.semantic === false ? null : mediaEmbeddingVersion();
  const saves = loadLibrarySaves(sqlite, model);
  const scope = options.ids?.length ? new Set(options.ids) : undefined;
  const index: NeighborStore = {
    neighbors: (vector, limit) => knnVec(sqlite, "clip", vector, limit),
  };
  const { pairs, groups } = matchLibrary(saves, {
    classifyUrl: options.classifyUrl,
    fingerprints: loadFingerprints(sqlite),
    semantic: model
      ? {
          model,
          /** For a few chosen Saves, asking the index costs less than reading all of it. */
          store: scope
            ? index
            : createNearVectors(
                readClipIndex(sqlite),
                SEMANTIC_DISTANCE,
                index,
              ),
        }
      : undefined,
    scope,
    dismissed: separateRelations(sqlite),
  });
  if (!sqlite.readonly) recordDuplicatePairs(sqlite, pairs, scope);
  return { pairs, groups, index: fingerprintIndexStatus(sqlite) };
}

/** Re-derives each URL's source identity the same way capture does, so two captures of one post meet. */
async function defaultClassifyUrl(): Promise<ClassifyUrl> {
  const [{ classifyUrl }, { normalizeUrl, sourceIdFromUrl }] =
    await Promise.all([
      import("../pipeline/extractors/classify"),
      import("../pipeline/url"),
    ]);
  return (raw) => {
    const url = normalizeUrl(raw);
    const source = classifyUrl(url);
    if (!source) return null;
    const sourceId = sourceIdFromUrl(source, url);
    return sourceId ? { source, sourceId } : null;
  };
}

export async function scanDuplicates(input: {
  ids?: ReadonlyArray<string>;
}): Promise<DuplicateScan> {
  const [{ getDb }, { readDismissals }] = await Promise.all([
    import("../../db"),
    import("./dismissals"),
  ]);
  const db = await getDb();
  /** `dismissed.json` stays the record of Keep Separate; the index is refreshed from it before each scan. */
  if (!db.$raw.readonly) syncSeparateRelations(db.$raw, readDismissals());
  return scanDuplicatesIn(db.$raw, {
    ids: input.ids,
    classifyUrl: await defaultClassifyUrl(),
  });
}
