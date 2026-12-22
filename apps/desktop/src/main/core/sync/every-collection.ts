import type { ImportCollection, ListKind } from "@pond/schema/db";
import type { CollectionEntry, UncollectedFiling } from "./collection-folders";
import { listGapNote } from "./sync-status";

export interface EveryCollectionPass {
  collections: Array<ImportCollection>;
  entries: Array<CollectionEntry>;
  gap: string | null;
  /** Every collection walk finished, at its end or at the saves Pond already had, rather than failing or running out of time. */
  finished: boolean;
}

export interface EveryCollectionWalk {
  list: () => Promise<
    | { ok: true; collections: ReadonlyArray<ImportCollection> }
    | { ok: false; reason: string }
  >;
  walk: (collections: ReadonlyArray<ImportCollection>) => Promise<
    | {
        ok: true;
        entries: Array<CollectionEntry>;
        reachedEnd: boolean;
        limited?: boolean;
      }
    | { ok: false; reason: string }
  >;
}

export const NO_COLLECTION_PASS: EveryCollectionPass = {
  collections: [],
  entries: [],
  gap: null,
  finished: false,
};

/** Filing is extra to the import, so a failed pass becomes a gap note instead of failing the sync. */
export async function walkEveryCollection(
  label: string,
  { list, walk }: EveryCollectionWalk,
): Promise<EveryCollectionPass> {
  const listed = await list();
  if (!listed.ok) {
    return { ...NO_COLLECTION_PASS, gap: listGapNote(label, listed.reason) };
  }
  const collections = listed.collections.map(({ id, name }) => ({ id, name }));
  if (collections.length === 0) return NO_COLLECTION_PASS;
  const walked = await walk(collections);
  if (!walked.ok) {
    return { ...NO_COLLECTION_PASS, gap: listGapNote(label, walked.reason) };
  }
  return {
    collections,
    entries: walked.entries,
    gap: walked.limited ? listGapNote(label, "rate_limited") : null,
    finished: walked.reachedEnd,
  };
}

/**
 * Which saves in no collection go in the Source's own Folder. A save counts
 * as in no collection only when no walk could have missed it: after every
 * collection was read to its end, that is every such save in the Library;
 * after walks that stopped at saves Pond already had, only the run's new
 * saves, which sit above where each walk stopped.
 */
export function uncollectedFiling(
  pass: Pick<EveryCollectionPass, "collections" | "finished">,
  run: {
    readToEnd: boolean;
    fresh: ReadonlyArray<{ sourceId: string; listKinds?: Array<ListKind> }>;
  },
): UncollectedFiling | null {
  if (pass.collections.length === 0 || !pass.finished) return null;
  if (run.readToEnd) return { kind: "library" };
  const sourceIds = run.fresh
    .filter((entry) => onSavedList(entry.listKinds))
    .map((entry) => entry.sourceId);
  return sourceIds.length > 0 ? { kind: "saves", sourceIds } : null;
}

/** Collections hold saves, so a post you only liked has no place in the Source's Folder. */
function onSavedList(listKinds: ReadonlyArray<ListKind> | undefined): boolean {
  return !listKinds?.length || listKinds.includes("saved");
}
