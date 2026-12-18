/** Save rows, loading, and mutations without Save UI, so Enrichment and Search can depend on them without a cycle. */
export {
  useBootReady,
  useLibraryEmpty,
  useRetainedSaves,
  useSave,
  useSavePaging,
  useSaves,
  useSavesById,
} from "./hooks/use-saves";
export {
  ensureSaves,
  invalidatePendingSaveHydration,
  reloadSaves,
} from "./lib/ensure-saves";
export { librarySavePages, readLibrarySaves } from "./lib/library-pages";
export { bulkMutation, mutateSave, trashSaves } from "./lib/mutate";
export { normalise, SavePatchesSchema } from "./lib/reconcile";
export { knownAspectFor } from "./state/aspect";
export {
  onPoolDirty,
  pool,
  protectSaves,
  savesStore,
  upsertSave,
} from "./state/pool";
