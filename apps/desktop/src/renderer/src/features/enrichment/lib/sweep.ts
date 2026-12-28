import { isManualSensitiveDecision } from "@pond/schema/content-safety";
import { withoutAgentHeld } from "@shared/derived-text";
import { enrichmentRestMs, enrichmentSuspended } from "@shared/machine-pace";
import type { WireSyncAction } from "@shared/wire";
import log from "electron-log/renderer";
import { enrichmentMonitor } from "@/features/enrichment/state/enrichment-monitor";
import {
  ensureSaves,
  librarySavePages,
  onPoolDirty,
  pool,
  readLibrarySaves,
  upsertSave,
} from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import {
  readMachinePace,
  retainMachinePace,
  subscribeMachinePace,
} from "@/shared/lib/machine-pace";
import { whenIdle } from "@/shared/lib/when-idle";
import { getPrefsSnapshot, subscribePrefsSnapshot } from "@/shared/state/prefs";
import { asReplaceable, finishReplacement, replacementFor } from "./agent-text";
import type { BacklogItem } from "./backlog";
import { createBacklogDrain, EnrichmentBacklog } from "./backlog";
import { releaseIdleInferenceWorker } from "./inference-client";
import { ENRICHERS, ENRICHERS_BY_ID } from "./registry";
import type { Enricher } from "./types";

type PrefsSnapshot = ReturnType<typeof getPrefsSnapshot>;

export function createEnrichmentPreferenceAccess(
  getPrefs: () => PrefsSnapshot,
) {
  return {
    /** The Library says what gets prepared, and each computer says whether it does the preparing. */
    enabled(enricher: Enricher, prefs = getPrefs()): boolean {
      return (
        prefs?.system.processOnThisDevice !== false && enricher.enabled(prefs)
      );
    },
    eligible(enricher: Enricher, save: Save, prefs = getPrefs()): boolean {
      return enricher.eligible(asReplaceable(save), prefs?.ai);
    },
    run(enricher: Enricher, save: Save) {
      return enricher.run(save, getPrefs()?.ai);
    },
  };
}

function mediaUnderstandingPreferenceKey(prefs: PrefsSnapshot): string {
  return JSON.stringify([
    prefs?.ai ?? null,
    prefs?.system.processOnThisDevice ?? null,
  ]);
}

export function subscribeMediaUnderstandingRefresh(dependencies: {
  getPrefs: () => PrefsSnapshot;
  subscribe: (listener: () => void) => () => void;
  refresh: () => void;
}): () => void {
  let preferenceKey = mediaUnderstandingPreferenceKey(dependencies.getPrefs());
  return dependencies.subscribe(() => {
    const nextKey = mediaUnderstandingPreferenceKey(dependencies.getPrefs());
    if (nextKey === preferenceKey) return;
    preferenceKey = nextKey;
    dependencies.refresh();
  });
}

const enrichmentPreferenceAccess =
  createEnrichmentPreferenceAccess(getPrefsSnapshot);

/** Pending pairs as key strings only. Models are CPU/GPU heavy and share the UI renderer, so the drain runs one pair at a time and resolves rows a page at a time. */
const backlog = new EnrichmentBacklog(ENRICHERS.map((enricher) => enricher.id));
const failed = new Set<string>();
const failureRecords = new Map<
  string,
  {
    key: string;
    saveId: string;
    title: string | null;
    task: string;
    reason: string;
  }
>();
const missingDuringSweep = new Set<string>();

export function isMissingMediaFailure(error: Error): boolean {
  if (error.message.startsWith("fetch failed (404)")) return true;
  return (
    error.name === "GemmaMediaUnderstandingError" &&
    error.message.includes("missing")
  );
}

export function saveNeedsEnrichment(
  save: { id: string; status?: string; deletedAt?: number | Date | null },
  missingIds: ReadonlySet<string>,
): boolean {
  if (save.deletedAt !== null || save.status !== "complete") {
    return false;
  }
  return !missingIds.has(save.id);
}

export async function refreshMissingOriginals(): Promise<ReadonlySet<string>> {
  const report = await window.pond.query("library.rescan", {});
  const missingOriginals = report.missingFiles;
  const ids = new Set(missingOriginals.map((save) => save.id));
  const stale: Array<string> = [];
  for (const key of failed) {
    const saveId = key.slice(key.indexOf(":") + 1);
    if (ids.has(saveId)) stale.push(key);
  }
  for (const key of stale) {
    failed.delete(key);
    failureRecords.delete(key);
  }
  enrichmentMonitor.set({
    missingOriginals,
    failedKeys: new Set(failed),
    failures: [...failureRecords.values()],
  });
  return ids;
}

function suspended(): boolean {
  return enrichmentSuspended(readMachinePace(), Date.now());
}

/** Scans wait out a pause here instead of giving up, so they go on from where they were and nothing has to be found twice. */
async function untilResumed(): Promise<void> {
  while (suspended()) {
    await new Promise<void>((resolve) => {
      const detach = subscribeMachinePace(() => {
        detach();
        resolve();
      });
    });
  }
}

const stats = {
  done: 0,
  totalMs: 0,
  byEnricher: new Map<string, { done: number; ms: number }>(),
};

function recordRun(enricher: Enricher, ms: number): void {
  stats.done += 1;
  stats.totalMs += ms;
  const e = stats.byEnricher.get(enricher.id) ?? { done: 0, ms: 0 };
  e.done += 1;
  e.ms += ms;
  stats.byEnricher.set(enricher.id, e);
  if (stats.done % 10 === 0) {
    const avg = Math.round(stats.totalMs / stats.done);
    log.info(
      `[enrichment] progress done=${stats.done} backlog=${backlog.size} avg=${avg}ms ` +
        `last=${enricher.id} (${Math.round(ms)}ms)`,
    );
  }
}

function publishActivity(): void {
  enrichmentMonitor.set({
    inflight: backlog.size,
    activeKeys: backlog.keys(),
    failedKeys: new Set(failed),
    failures: [...failureRecords.values()],
  });
}

function rememberFailure(
  key: string,
  save: Save,
  task: string,
  reason: string,
): void {
  failed.add(key);
  failureRecords.set(key, {
    key,
    saveId: save.id,
    title: save.title ?? null,
    task,
    reason,
  });
}

function keyFor(enricher: Enricher, save: Save): string {
  return `${enricher.id}:${save.id}`;
}

let workedMs = 0;

/**
 * Rests between runs so the CPU and GPU return to idle instead of staying near 100% for a whole
 * backlog. requestIdleCallback fires at once on an idle machine, so it can't pace them.
 */
async function cooldown(lastRunMs: number): Promise<void> {
  workedMs += lastRunMs;
  if (suspended()) return;
  const rest = enrichmentRestMs(workedMs, readMachinePace());
  if (rest === 0) return;
  workedMs = 0;
  await new Promise((resolve) => {
    setTimeout(resolve, rest);
  });
}

function dependenciesSatisfied(
  enricher: Enricher,
  save: Save,
  prefs: ReturnType<typeof getPrefsSnapshot>,
): boolean {
  if (!enricher.dependsOn) return true;
  for (const depId of enricher.dependsOn) {
    const dep = ENRICHERS_BY_ID.get(depId);
    if (!dep) continue;
    if (
      enrichmentPreferenceAccess.enabled(dep, prefs) &&
      enrichmentPreferenceAccess.eligible(dep, save, prefs)
    ) {
      return false;
    }
  }
  return true;
}

async function persist(enricher: Enricher, save: Save): Promise<void> {
  const result = await enrichmentPreferenceAccess.run(enricher, save);
  if (result === null) {
    rememberFailure(
      keyFor(enricher, save),
      save,
      enricher.id,
      "Couldn't finish",
    );
    return;
  }
  const current = pool.get(save.id);
  const replaces = replacementFor(save.id);
  const kept = <T extends object>(patch: T): T =>
    current ? withoutAgentHeld(patch, current, replaces) : patch;
  const optimistic = result.optimistic && kept(result.optimistic);
  const derived = result.derived && kept(result.derived);
  /** Classification may still be running when the user corrects the Save. */
  if (
    enricher.id === "sensitive-content" &&
    isManualSensitiveDecision(current?.sensitiveModel)
  ) {
    return;
  }
  if (optimistic && current) upsertSave({ ...current, ...optimistic });
  if (derived && Object.keys(derived).length > 0) {
    try {
      await window.pond.query("saves.patchDerived", {
        id: save.id,
        patch: derived,
        ...(replaces && { replaces }),
      });
    } catch (error) {
      log.warn(`[enrichment] persist failed (${enricher.id})`, error);
      return;
    }
  }
  if (result.derived) finishReplacement(save.id, result.derived);
}

async function loadPage(saveIds: ReadonlyArray<string>): Promise<void> {
  const evicted = saveIds.filter((id) => !pool.get(id));
  if (evicted.length === 0) return;
  await ensureSaves(evicted).catch((cause: unknown) => {
    log.warn("[enrichment] page load failed", cause);
  });
}

/** Resolves the row at run time, so nothing heavier than a key waits in the backlog and media is decoded only inside this run. */
async function runItem(item: BacklogItem): Promise<number | null> {
  const enricher = ENRICHERS_BY_ID.get(item.enricherId);
  if (!enricher) return null;
  await whenIdle();
  const current = pool.get(item.saveId);
  const prefs = getPrefsSnapshot();
  if (
    suspended() ||
    missingDuringSweep.has(item.saveId) ||
    failed.has(item.key) ||
    !current ||
    !enrichmentPreferenceAccess.enabled(enricher, prefs) ||
    !enrichmentPreferenceAccess.eligible(enricher, current, prefs) ||
    !dependenciesSatisfied(enricher, current, prefs)
  ) {
    return null;
  }
  const startedAt = performance.now();
  let elapsed: number;
  try {
    await persist(enricher, current);
  } catch (error) {
    if (error instanceof Error && isMissingMediaFailure(error)) {
      missingDuringSweep.add(item.saveId);
      const existing = enrichmentMonitor.snapshot().missingOriginals;
      if (!existing.some((entry) => entry.id === item.saveId)) {
        enrichmentMonitor.set({
          missingOriginals: [
            ...existing,
            { id: item.saveId, title: current.title ?? null },
          ],
        });
      }
    } else {
      rememberFailure(
        item.key,
        current,
        enricher.id,
        error instanceof Error && error.message
          ? error.message
          : "Couldn't finish",
      );
    }
    log.warn(`[enrichment] ${enricher.id} failed for ${item.saveId}`, error);
  } finally {
    elapsed = performance.now() - startedAt;
    recordRun(enricher, elapsed);
  }
  await cooldown(elapsed);
  return elapsed;
}

const drain = createBacklogDrain(backlog, {
  suspended,
  load: loadPage,
  run: runItem,
  recycle: releaseIdleInferenceWorker,
  changed: publishActivity,
});

function startDrain(): void {
  drain().catch((cause: unknown) => {
    log.warn("[enrichment] drain stopped", cause);
  });
}

/**
 * Checking every original walks the whole Library on disk. The startup scan already marks Saves
 * with missing files as failed, so a sweep repeats it only when someone asks.
 */
let originalsCheckDue = false;
let mutationGeneration = 0;
let lastFullScanGeneration = -1;
/** The last full scan missed a page, so the next resume repeats it rather than waiting for the timer. */
let fullScanDue = false;

/** Rows a full scan reads per page. Each page is checked and dropped, so the scan holds this many rows, not the Library. */
const SCAN_PAGE_SIZE = 250;

/** Adds every eligible pair for these Saves to the backlog and counts eligible Saves per enricher. */
function queueEligible(
  candidates: ReadonlyArray<Save>,
  prefs: PrefsSnapshot,
  missingIds: ReadonlySet<string>,
  eligibleCounts: Map<string, number>,
): void {
  const saves = candidates.filter((s) => saveNeedsEnrichment(s, missingIds));
  for (const enricher of ENRICHERS) {
    if (!enrichmentPreferenceAccess.enabled(enricher, prefs)) continue;
    let eligible = 0;
    for (const save of saves) {
      if (!enrichmentPreferenceAccess.eligible(enricher, save, prefs)) continue;
      eligible += 1;
      if (missingDuringSweep.has(save.id)) continue;
      if (failed.has(keyFor(enricher, save))) continue;
      if (!dependenciesSatisfied(enricher, save, prefs)) continue;
      backlog.add(enricher.id, save.id);
    }
    if (eligible > 0) {
      eligibleCounts.set(
        enricher.id,
        (eligibleCounts.get(enricher.id) ?? 0) + eligible,
      );
    }
  }
}

/** Rebuilds the backlog for these Saves alone. Rows the pool has evicted or never held are read from the Library, so their work isn't dropped. */
async function queueScope(
  scope: ReadonlySet<string>,
  prefs: PrefsSnapshot,
  missingIds: ReadonlySet<string>,
  eligibleCounts: Map<string, number>,
): Promise<void> {
  const held: Array<Save> = [];
  const absent: Array<string> = [];
  for (const id of scope) {
    const save = pool.get(id);
    if (save) held.push(save);
    else absent.push(id);
  }
  held.sort((a, b) => b.savedAt - a.savedAt);
  backlog.forget(held.map((save) => save.id));
  queueEligible(held, prefs, missingIds, eligibleCounts);
  for (let at = 0; at < absent.length; at += SCAN_PAGE_SIZE) {
    const ids = absent.slice(at, at + SCAN_PAGE_SIZE);
    try {
      const rows = await readLibrarySaves(ids);
      const candidates = rows.map((row) => pool.get(row.id) ?? row);
      backlog.forget(ids);
      queueEligible(candidates, prefs, missingIds, eligibleCounts);
    } catch (error) {
      log.warn("[enrichment] changed Saves failed to load", error);
    }
  }
}

/** Walks the whole Library a page at a time from the main process, not the pool, which holds only the rows the UI has paged in. Resolves false when a page failed to load, so the scan did not see every Save. */
async function queueLibrary(
  prefs: PrefsSnapshot,
  missingIds: ReadonlySet<string>,
  eligibleCounts: Map<string, number>,
): Promise<boolean> {
  try {
    for await (const page of librarySavePages(SCAN_PAGE_SIZE)) {
      /** The pool's copy carries optimistic results the database may not have yet. */
      const candidates = page.map((row) => pool.get(row.id) ?? row);
      queueEligible(candidates, prefs, missingIds, eligibleCounts);
      startDrain();
      /** A long Library takes a hundred pages, read right after launch, when someone is starting to use the app. */
      await whenIdle();
      await untilResumed();
    }
    return true;
  } catch (error) {
    log.warn("[enrichment] library page failed", error);
    return false;
  }
}

async function scan(ids?: ReadonlyArray<string>): Promise<void> {
  await untilResumed();
  const prefs = getPrefsSnapshot();
  const scope = ids && ids.length > 0 ? new Set(ids) : null;
  let missingIds: ReadonlySet<string> = new Set(
    enrichmentMonitor.snapshot().missingOriginals.map((save) => save.id),
  );
  if (!scope && originalsCheckDue) {
    originalsCheckDue = false;
    try {
      missingIds = await refreshMissingOriginals();
    } catch (error) {
      log.warn("[enrichment] missing-file check failed", error);
    }
  }
  const eligibleCounts = new Map<string, number>();
  if (scope) {
    await queueScope(scope, prefs, missingIds, eligibleCounts);
  } else {
    backlog.clear();
    fullScanDue = !(await queueLibrary(prefs, missingIds, eligibleCounts));
    if (!fullScanDue) lastFullScanGeneration = mutationGeneration;
  }
  publishActivity();
  if (eligibleCounts.size > 0) {
    const pending = [...eligibleCounts].map(([id, count]) => `${id}=${count}`);
    log.info(
      `[enrichment] scan backlog ${pending.join(" ")} (queued=${backlog.size})`,
    );
  }
  startDrain();
}

let sweepStarted = false;
let scanScheduled = false;
let pendingScope: Set<string> | null = null;
/** A full scan awaits page loads, so scans run one after another instead of interleaving their backlog changes. */
let scanQueue: Promise<void> = Promise.resolve();
const FULL_SCAN_MS = 15 * 60_000;

function scheduleScan(ids?: ReadonlyArray<string>): void {
  const scoped = ids && ids.length > 0 ? ids : null;
  if (scanScheduled) {
    if (!scoped) pendingScope = null;
    else if (pendingScope !== null)
      for (const id of scoped) pendingScope.add(id);
    return;
  }
  scanScheduled = true;
  pendingScope = scoped ? new Set(scoped) : null;
  setTimeout(() => {
    /** Everything asked for during a pause joins this one scan. */
    void untilResumed()
      .then(() => whenIdle())
      .then(async () => {
        scanScheduled = false;
        const scope = pendingScope ? [...pendingScope] : undefined;
        pendingScope = null;
        scanQueue = scanQueue
          .then(() => scan(scope))
          .catch((cause: unknown) => {
            log.warn("[enrichment] scan failed", cause);
          });
        await scanQueue;
      });
  }, 250);
}

export function rescanEnrichment(ids?: ReadonlyArray<string>): void {
  if (ids && ids.length > 0) {
    const scope = new Set(ids);
    for (const key of failed) {
      if (!scope.has(key.slice(key.indexOf(":") + 1))) continue;
      failed.delete(key);
      failureRecords.delete(key);
    }
    publishActivity();
    scheduleScan(ids);
    return;
  }
  originalsCheckDue = true;
  retryEverything();
}

function retryEverything(): void {
  failed.clear();
  failureRecords.clear();
  publishActivity();
  scheduleScan();
}

/** A download can finish for a Save the pool doesn't hold, and nothing else would queue it before the next full scan. */
function changedOutsidePool({ action, data, modelId }: WireSyncAction) {
  return (
    action === "U" &&
    data !== null &&
    ("files" in data || "status" in data) &&
    !pool.get(modelId)
  );
}

export function startEnrichmentSweep(): () => void {
  if (sweepStarted) return () => {};
  sweepStarted = true;
  const hydrations = ENRICHERS.flatMap((e) =>
    e.hydrate
      ? [
          e.hydrate().catch((cause: unknown) => {
            log.warn(`[enrichment] hydrate failed (${e.id})`, cause);
          }),
        ]
      : [],
  );
  void Promise.all(hydrations).then(() => scheduleScan());
  const detachPrefs = subscribeMediaUnderstandingRefresh({
    getPrefs: getPrefsSnapshot,
    subscribe: subscribePrefsSnapshot,
    refresh: retryEverything,
  });
  const detachDirty = onPoolDirty((ids) => {
    mutationGeneration += 1;
    scheduleScan(ids);
  });
  /** The pool ignores edits to Saves it doesn't hold, and an MCP client or a synced Mac can make them while the window is hidden. */
  const detachSync = window.pond.onSyncAction((action) => {
    if (action.modelName !== "save") return;
    if (suspended() || changedOutsidePool(action)) {
      scheduleScan([action.modelId]);
    }
  });
  const fullScanTimer = setInterval(() => {
    if (suspended()) return;
    if (lastFullScanGeneration !== mutationGeneration) scheduleScan();
  }, FULL_SCAN_MS);

  let wasSuspended = suspended();
  const detachPace = subscribeMachinePace(() => {
    const next = suspended();
    /** Only the models are heavy. The backlog is keys that runItem checks again, so it stays and the drain picks it up. */
    if (next) void releaseIdleInferenceWorker();
    if (wasSuspended && !next) {
      startDrain();
      if (fullScanDue) scheduleScan();
    }
    wasSuspended = next;
  });
  const releasePace = retainMachinePace();

  return () => {
    detachDirty();
    detachSync();
    detachPrefs();
    clearInterval(fullScanTimer);
    detachPace();
    releasePace();
  };
}
