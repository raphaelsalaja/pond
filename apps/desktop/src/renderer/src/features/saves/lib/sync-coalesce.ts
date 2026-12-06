import log from "electron-log/renderer";
import { bulkUpsertSaves, deleteSave, pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { noteArrivals } from "./arrivals";
import { reloadSaves } from "./ensure-saves";
import { onFrameOrTimeout } from "./frame-or-timeout";
import { applyAction, normalise } from "./reconcile";
import type { SyncActionEvent } from "./reconcile";

const pending = new Map<string, Save>();
const pendingDeletes = new Set<string>();
const pendingTaskRefresh = new Set<string>();
/** Ids inserted since the last flush; the ones the pool didn't hold are new arrivals. */
const pendingInserts = new Set<string>();
let flushScheduled = false;

/** A hidden or occluded window draws no frames, so a timer flushes when no frame comes. */
const FLUSH_FALLBACK_MS = 250;

function scheduleFlush(): void {
  if (flushScheduled) return;
  flushScheduled = true;
  const run = () => {
    flushScheduled = false;
    const deletes = [...pendingDeletes];
    pendingDeletes.clear();
    const upserts = [...pending.values()];
    pending.clear();
    const refresh = [...pendingTaskRefresh];
    pendingTaskRefresh.clear();
    for (const id of deletes) deleteSave(id);
    const inserted = new Set(pendingInserts);
    pendingInserts.clear();
    noteArrivals(
      upserts.flatMap((save) =>
        inserted.has(save.id) && !pool.get(save.id) ? [save.id] : [],
      ),
    );
    if (upserts.length > 0) bulkUpsertSaves(upserts);
    if (refresh.length > 0) {
      reloadSaves(refresh).catch((cause: unknown) =>
        log.warn("[pond saves] task refresh failed", cause),
      );
    }
  };
  if ("requestAnimationFrame" in globalThis) {
    onFrameOrTimeout(run, FLUSH_FALLBACK_MS);
  } else {
    queueMicrotask(run);
  }
}

export function applyActionCoalesced(event: SyncActionEvent): void {
  if (event.modelName !== "save") {
    applyAction(event);
    return;
  }

  if (event.action === "D") {
    pending.delete(event.modelId);
    pendingInserts.delete(event.modelId);
    pendingDeletes.add(event.modelId);
    scheduleFlush();
    return;
  }

  pendingDeletes.delete(event.modelId);

  if (event.action === "I") {
    const save = normalise(event.data);
    if (save) {
      pending.set(save.id, save);
      pendingInserts.add(save.id);
      scheduleFlush();
    }
    return;
  }

  if (event.action === "U") {
    const patch = event.data;
    const base = pending.get(event.modelId) ?? pool.get(event.modelId);
    if (!base && !patch?.url) return;
    const merged = normalise(
      base
        ? { ...base, ...patch, id: base.id }
        : { ...patch, id: event.modelId },
    );
    if (merged) {
      /** Status patches carry no tasks, so a Save that stops between in-flight polls refetches the tasks that explain why. */
      if (
        base &&
        base.status !== merged.status &&
        (merged.status === "failed" || merged.status === "skipped")
      ) {
        pendingTaskRefresh.add(merged.id);
      }
      pending.set(merged.id, merged);
      scheduleFlush();
    }
    return;
  }

  if (event.action === "A") {
    const base = pending.get(event.modelId) ?? pool.get(event.modelId);
    if (!base) return;
    const merged = normalise({
      ...base,
      ...event.data,
      id: base.id,
    });
    if (merged) {
      pending.set(merged.id, merged);
      scheduleFlush();
    }
  }
}
