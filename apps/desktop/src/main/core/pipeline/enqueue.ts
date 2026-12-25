import type { ListKind, Save, Source } from "@pond/schema/db";
import { mergeListKinds } from "@pond/schema/list-kinds";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { broadcastSyncAction } from "../executor";
import { newSaveInboxForTrigger } from "../inbox";
import { persistSave } from "../persist-save";
import type { ImportableCookie } from "../refresh/harvest-window/session";
import { restoreSave } from "../restore-save";
import { prepareEnqueuedArrivals } from "../rules/intake";
import { listAccounts } from "../sync/accounts";
import {
  enqueueCandidateKey,
  normalizeEnqueueItems,
  normalizeUrl,
  saveIdentityForUrl,
} from "./enqueue-input";
import type {
  DiskCheck,
  EnqueueCandidate,
  EnqueueItem,
  EnqueueOptions,
} from "./enqueue-input";
import {
  createEnqueueBundle,
  openEnqueuePersistence,
  persistMergedListKinds,
} from "./enqueue-persistence";
import type { EnqueuePersistence } from "./enqueue-persistence";
import {
  promoteInteractiveSaveTasks,
  rependArchiveForCookies,
  resetTasksForSave,
  reviveSkippedSave,
} from "./enqueue-scheduling";
import { classifyUrlToSource } from "./extractors";
import { UnsupportedError } from "./extractors/errors";
import {
  harvestSeedRepeatsFailure,
  harvestShouldAdoptSave,
  harvestShouldIgnoreSave,
  harvestShouldReseedSave,
  harvestShouldRestoreSave,
  harvestShouldReviveSave,
} from "./harvest-policy";
import { isHealableSave, loadSaveFailure } from "./healable-saves";
import { listKindsFromTrigger } from "./list-kinds";
import { stashPageCookies } from "./page-cookies";
import { isInteractiveTrigger } from "./priority";
import { kickReconciler } from "./reconciler-client";
import { reseedKeepingRicher } from "./reseed";
import {
  applySeedToExistingSave,
  mergeSeedIntoExistingSave,
  persistEnrichment,
  rependFetchAvatar,
} from "./seed";
import { isShortLink, resolveShortLink } from "./short-links";
import { sourceIdFromUrl } from "./url";

export {
  type EnqueueItem,
  type EnqueueOptions,
  normalizeUrl,
} from "./enqueue-input";
export { resetTasksForSave, retryFailedSaves } from "./enqueue-scheduling";

function stashWebCookiesThenKick(
  saveId: string,
  source: Source,
  cookies: Array<ImportableCookie> | undefined,
): void {
  if (source === "web" && cookies && cookies.length > 0) {
    stashPageCookies(saveId, cookies);
  }
  kickReconciler();
}

async function adoptOrphanedSave(
  current: Pick<Save, "id" | "accountId">,
  opts: EnqueueOptions,
): Promise<void> {
  const { accountId } = opts;
  if (!accountId) return;
  const connected = new Set((await listAccounts()).map((a) => a.id));
  if (
    !harvestShouldAdoptSave(current, accountId, connected, opts.adoptOrphaned)
  ) {
    return;
  }
  await persistSave(
    current.id,
    { accountId },
    { actorReason: opts.trigger ?? "pipeline:enqueue:adopt" },
  );
  log.info("[pond pipeline:enqueue] adopted save from disconnected account", {
    id: current.id,
    from: current.accountId,
    to: accountId,
  });
}

export interface EnqueueOneResult {
  id: string;
  created: boolean;
  reseeded?: boolean;
  restored?: boolean;
}

export interface EnqueueManyResult {
  created: number;
  existing: number;
  failed: number;
  createdIds: Array<string>;
}

function isItemList(
  input: string | ReadonlyArray<EnqueueItem>,
): input is ReadonlyArray<EnqueueItem> {
  return Array.isArray(input);
}

export function enqueue(
  url: string,
  opts?: EnqueueOptions,
): Promise<EnqueueOneResult>;
export function enqueue(
  items: ReadonlyArray<EnqueueItem>,
  opts?: EnqueueOptions,
): Promise<EnqueueManyResult>;
export async function enqueue(
  input: string | ReadonlyArray<EnqueueItem>,
  opts: EnqueueOptions = {},
): Promise<EnqueueOneResult | EnqueueManyResult> {
  if (isItemList(input)) return enqueueMany(input, opts);
  return enqueueOne(input, opts);
}

/**
 * Queues the links of one import. They share one disk check, repeated every `DISK_CHECK_MS`,
 * because each check lists the whole Library.
 */
export function linkImporter(
  trigger: string,
): (url: string, listKinds?: Array<ListKind>) => Promise<EnqueueOneResult> {
  const diskCheck: DiskCheck = { at: 0 };
  return (url, listKinds) => enqueue(url, { trigger, listKinds, diskCheck });
}

/** The Save enqueue would answer "Already in Pond" with, or null. Trashed and skipped Saves don't count, since saving them again brings them back. */
export async function findSaveForUrl(rawUrl: string): Promise<string | null> {
  const identity = saveIdentityForUrl(rawUrl);
  if (!identity) return null;
  const persistence = await openEnqueuePersistence();
  const current = await persistence.loadExistingSave(
    identity.source,
    identity.sourceId,
    identity.url,
  );
  return current && !harvestShouldIgnoreSave(current) ? current.id : null;
}

/** How long an import trusts its last disk check. */
export const DISK_CHECK_MS = 5000;

/** Another computer sharing the Library may have saved this post already; its item folder is on disk before this index sees it. */
async function existingSaveOnDisk(
  persistence: EnqueuePersistence,
  source: Source,
  sourceId: string,
  url: string,
  diskCheck: DiskCheck | undefined,
): Promise<Save | undefined> {
  if (diskCheck && Date.now() - diskCheck.at < DISK_CHECK_MS) return undefined;
  const found = await persistence.indexUnseenLibraryItems();
  if (diskCheck) diskCheck.at = Date.now();
  if (found === 0) return undefined;
  return persistence.loadExistingSave(source, sourceId, url);
}

/** A short link carries no post id, so its Save is keyed by the post it opens. A Save already kept under the short link stays there. */
async function resolveEnqueueUrl(
  persistence: EnqueuePersistence,
  rawUrl: string,
  opts: EnqueueOptions,
): Promise<string> {
  if (!isShortLink(rawUrl)) return rawUrl;
  const identity = saveIdentityForUrl(rawUrl);
  const held =
    identity &&
    (await persistence.loadExistingSave(identity.source, identity.sourceId));
  return held ? rawUrl : resolveShortLink(rawUrl, opts.followShortLink);
}

async function enqueueOne(
  rawUrl: string,
  opts: EnqueueOptions = {},
): Promise<EnqueueOneResult> {
  const persistence = await openEnqueuePersistence();
  const normalizedUrl = normalizeUrl(
    await resolveEnqueueUrl(persistence, rawUrl, opts),
  );
  const classification = classifyUrlToSource(normalizedUrl);
  if (!classification.source) {
    throw new UnsupportedError(`no extractor matches url: ${rawUrl}`);
  }
  const source = classification.source;
  const sourceId = sourceIdFromUrl(source, normalizedUrl);
  if (!sourceId) {
    throw new UnsupportedError(
      `could not derive sourceId for ${normalizedUrl}`,
    );
  }

  const current =
    (await persistence.loadExistingSave(source, sourceId, normalizedUrl)) ??
    (await existingSaveOnDisk(
      persistence,
      source,
      sourceId,
      normalizedUrl,
      opts.diskCheck,
    ));
  const incomingKinds = mergeListKinds(
    opts.listKinds,
    listKindsFromTrigger(opts.trigger),
  );

  if (current) {
    const interactive = isInteractiveTrigger(opts.trigger);
    await persistMergedListKinds(
      current.id,
      current.listKinds,
      incomingKinds,
      opts.trigger ?? "pipeline:enqueue",
    );
    await adoptOrphanedSave(current, opts);
    const existing: EnqueueOneResult = { id: current.id, created: false };
    if (harvestShouldRestoreSave(current, interactive)) {
      await restoreSave(current.id, opts.trigger ?? "enqueue:restore");
      current.deletedAt = null;
      existing.restored = true;
      log.info("[pond pipeline:enqueue] restored save from trash", {
        id: current.id,
        source,
        trigger: opts.trigger,
      });
    }
    const revived = harvestShouldReviveSave(current, interactive);
    if (revived) {
      await reviveSkippedSave(current, opts.trigger, opts.generationId);
      current.status = "ingesting";
      existing.restored = true;
    }
    if (harvestShouldIgnoreSave(current)) {
      stashWebCookiesThenKick(current.id, source, opts.cookies);
      log.info("[pond pipeline:enqueue] existing save", {
        id: current.id,
        source,
        trigger: opts.trigger,
        ignored: current.status,
      });
      return { id: current.id, created: false };
    }
    if (interactive && current.status === "ingesting") {
      await promoteInteractiveSaveTasks(current.id);
    }
    const retrying =
      opts.seed !== undefined &&
      current.status === "ingesting" &&
      isHealableSave(await getDb(), current.id);
    if (
      opts.seed &&
      (revived || harvestShouldReseedSave(current, { retrying }))
    ) {
      const { narrowToSplit } = await import("../split-save-plan");
      const seed = {
        ...opts.seed,
        rawJson: narrowToSplit(opts.seed.rawJson, current.rawJson?.split),
      };
      const repeats =
        !opts.force &&
        !revived &&
        harvestSeedRepeatsFailure(
          current,
          seed,
          loadSaveFailure(await getDb(), current.id),
        );
      if (repeats) {
        log.info("[pond pipeline:enqueue] seed repeats a failed ingest", {
          id: current.id,
          source,
          trigger: opts.trigger,
          status: current.status,
        });
      } else {
        const wasStatus = current.status;
        await resetTasksForSave(
          current.id,
          opts.trigger ?? "enqueue:reseed-failed",
          opts.generationId,
        );
        await applySeedToExistingSave(
          current.id,
          reseedKeepingRicher(current, seed),
        );
        stashWebCookiesThenKick(current.id, source, opts.cookies);
        log.info(
          `[pond pipeline:enqueue] reseeded ${wasStatus === "failed" ? "failed" : "retrying"} save`,
          { id: current.id, source, trigger: opts.trigger },
        );
        return { ...existing, reseeded: true };
      }
    }
    if (opts.force) {
      await resetTasksForSave(
        current.id,
        opts.trigger ?? "enqueue:force",
        opts.generationId,
      );
    } else if (opts.seed) {
      const merge = mergeSeedIntoExistingSave(current, opts.seed);
      if (merge.changed) {
        await persistEnrichment(current.id, merge);
        if (merge.didFillAvatarUrl) {
          await rependFetchAvatar(current.id);
        }
        log.info("[pond pipeline:enqueue] enriched existing save", {
          id: current.id,
          source,
          trigger: opts.trigger,
          filled: merge.filled,
        });
      }
    } else if (
      source === "web" &&
      (opts.cookies?.length ?? 0) > 0 &&
      (current.status === "complete" || current.status === "failed")
    ) {
      await rependArchiveForCookies(current.id);
    }
    stashWebCookiesThenKick(current.id, source, opts.cookies);
    log.info("[pond pipeline:enqueue] existing save", {
      id: current.id,
      source,
      trigger: opts.trigger,
      force: opts.force === true,
    });
    return existing;
  }

  const now = new Date();
  const candidate: EnqueueCandidate = {
    url: normalizedUrl,
    source,
    sourceId,
    listKinds: incomingKinds,
  };
  if (opts.seed) candidate.seed = opts.seed;
  const bundle = createEnqueueBundle(
    candidate,
    opts,
    now,
    opts.trigger ?? "pipeline:enqueue",
    await newSaveInboxForTrigger(opts.trigger),
  );
  const recordArrivals = await prepareEnqueuedArrivals(
    [bundle.save],
    opts.trigger,
    opts.accountId,
  );
  const insertedAction = persistence.insertBundle(bundle, recordArrivals);
  /** Another caller saved this post since the lookup above, so add to that Save instead. */
  if (!insertedAction) return enqueueOne(normalizedUrl, opts);
  broadcastSyncAction(insertedAction);

  log.info("[pond pipeline:enqueue] created save", {
    id: bundle.save.id,
    source,
    sourceId,
    trigger: opts.trigger,
  });
  stashWebCookiesThenKick(bundle.save.id, source, opts.cookies);
  return { id: bundle.save.id, created: true };
}

const BULK_INSERT_CHUNK = 100;

async function enqueueMany(
  items: ReadonlyArray<EnqueueItem>,
  opts: EnqueueOptions = {},
): Promise<EnqueueManyResult> {
  const persistence = await openEnqueuePersistence();
  const result: EnqueueManyResult = {
    created: 0,
    existing: 0,
    failed: 0,
    createdIds: [],
  };
  const resolved: Array<EnqueueItem> = [];
  for (const item of items) {
    const url = await resolveEnqueueUrl(persistence, item.url, opts);
    resolved.push({ ...item, url });
  }
  const normalized = normalizeEnqueueItems(resolved, opts.trigger);
  const { candidates } = normalized;
  result.failed = normalized.failed;
  if (candidates.length === 0) return result;

  let existingKeys = await persistence.loadExistingCandidateKeys(candidates);
  if (
    candidates.some(
      (candidate) => !existingKeys.has(enqueueCandidateKey(candidate)),
    ) &&
    (await persistence.indexUnseenLibraryItems()) > 0
  ) {
    existingKeys = await persistence.loadExistingCandidateKeys(candidates);
  }

  const fresh: Array<EnqueueCandidate> = [];
  const existing: Array<EnqueueCandidate> = [];
  for (const candidate of candidates) {
    if (existingKeys.has(enqueueCandidateKey(candidate))) {
      existing.push(candidate);
    } else {
      fresh.push(candidate);
    }
  }

  const enqueueExisting = async (candidate: EnqueueCandidate) => {
    try {
      const one: EnqueueOptions = {
        trigger: opts.trigger,
        force: opts.force,
        accountId: opts.accountId,
        adoptOrphaned: opts.adoptOrphaned,
        listKinds: candidate.listKinds,
      };
      if (candidate.seed) one.seed = candidate.seed;
      await enqueueOne(candidate.url, one);
      result.existing += 1;
    } catch (error) {
      result.failed += 1;
      log.warn(
        "[pond pipeline:enqueue] many existing item failed",
        candidate.url,
        error,
      );
    }
  };
  for (const candidate of existing) await enqueueExisting(candidate);

  if (fresh.length === 0) {
    if (result.existing > 0) kickReconciler();
    return result;
  }

  const now = new Date();
  const actorReason = opts.trigger ?? "pipeline:enqueue:many";
  const inbox = await newSaveInboxForTrigger(opts.trigger);
  const bundles = fresh.map((candidate) =>
    createEnqueueBundle(candidate, opts, now, actorReason, inbox),
  );
  const recordArrivals = await prepareEnqueuedArrivals(
    bundles.map((bundle) => bundle.save),
    opts.trigger,
    opts.accountId,
  );
  const insertedActions = await persistence.insertBundles(
    bundles,
    BULK_INSERT_CHUNK,
    recordArrivals,
    opts.storeOldestFirst,
  );

  result.createdIds = insertedActions.map((action) => action.modelId);
  result.created = result.createdIds.length;
  for (const action of insertedActions) {
    broadcastSyncAction(action);
  }
  const createdIds = new Set(result.createdIds);
  for (const [index, bundle] of bundles.entries()) {
    const candidate = fresh[index];
    /** Another caller saved this post since the lookup above. */
    if (candidate && !createdIds.has(bundle.action.modelId)) {
      await enqueueExisting(candidate);
    }
  }
  kickReconciler();
  log.info("[pond pipeline:enqueue] many", {
    created: result.created,
    existing: result.existing,
    failed: result.failed,
    trigger: opts.trigger,
  });
  return result;
}
