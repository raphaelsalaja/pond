import { SavePageSchema } from "../lib/library-pages";
import { SavePatchesSchema } from "../lib/reconcile";
import { readSnapshot, scheduleSnapshotWrite } from "../lib/snapshot";
import { applyActionCoalesced } from "../lib/sync-coalesce";
import { createSaveBootstrap } from "./save-bootstrap";

export function createPoolBootstrap() {
  return createSaveBootstrap({
    readSnapshot,
    scheduleSnapshotWrite,
    applyActionCoalesced,
    rendererReady: () => window.pond.rendererReady(),
    onSyncAction: (callback) => window.pond.onSyncAction(callback),
    loadAll: async () =>
      SavePatchesSchema.parse(await window.pond.query("saves.list", {})),
    loadPage: async (params) =>
      SavePageSchema.parse(await window.pond.query("saves.listPage", params)),
  });
}

export const { bootPool, pagingStore } = createPoolBootstrap();
