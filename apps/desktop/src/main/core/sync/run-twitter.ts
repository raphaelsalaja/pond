import type { ConnectedAccount, Source } from "@pond/schema/db";
import type { SyncRunEvent } from "@pond/schema/events";
import log from "electron-log/main.js";
import { accountImportScope } from "../../../shared/import-scope";
import { getDb } from "../../db";
import { enqueue } from "../pipeline/enqueue";
import type { EnqueueItem } from "../pipeline/enqueue";
import { mergeListKindsOntoExisting } from "../pipeline/list-kinds";
import {
  createQueueGeneration,
  releaseQueueGeneration,
} from "../pipeline/queue-generations";
import {
  walkTurnedAway,
  walkUnanswered,
  withKnownEnd,
} from "../pipeline/source-admission";
import {
  harvestTwitterBookmarkFolder,
  harvestTwitterBookmarks,
  harvestTwitterLikes,
  listSourceCollections,
} from "../refresh/harvest-window";
import { addCollectionEntry } from "../refresh/harvest/collection-entries";
import type {
  BookmarksHarvestArgs,
  BookmarksHarvestResult,
} from "../refresh/harvest/twitter";
import { getAccount, partitionForAccount } from "./accounts";
import { fileIntoFolders } from "./collection-folders";
import { planContinuation, remainNote } from "./continuation";
import {
  NO_COLLECTION_PASS,
  uncollectedFiling,
  walkEveryCollection,
} from "./every-collection";
import { mergeEntryListKinds, stampListKind, unionById } from "./harvest-union";
import { collectionCheckDue, listHarvestPlan } from "./import-scope";
import {
  formatListResume,
  parseListResume,
  placeToKeep,
  resumeArgs,
  stoppedAt,
} from "./list-resume";
import {
  loadSyncBaseline,
  patchAccountSync,
  persistWatermark,
} from "./sync-baseline";
import {
  forgetRevivedDeletions,
  loadSyncRecovery,
  pickRecovery,
} from "./sync-recovery";
import { emit, listGapNote } from "./sync-status";
import { harvestConfiguredTwitterLikes } from "./twitter-likes";
import { repairTweetLinks } from "./twitter-link-repair";
import { buildTwitterBookmarkSeed } from "./twitter-seed";

export async function syncTwitter(
  account: ConnectedAccount,
  signal: AbortSignal,
  ev: SyncRunEvent,
  forceFull = false,
  continuing = false,
): Promise<void> {
  const source: Source = "twitter";
  const accountId = account.id;
  const db = await getDb();
  const baseline = await loadSyncBaseline(account, forceFull);
  const knownIds = baseline.knownIds;
  const repairLinks = !account.sync.tweetLinksRepairedAt;
  const readAll = baseline.full || repairLinks;
  await patchAccountSync(accountId, { knownCount: baseline.total });
  const healing = loadSyncRecovery(db, source);
  log.info(
    `[pond sync:twitter] starting for @${account.handle ?? accountId}; ${baseline.total} tweets already in library (${healing.healable.size} to heal, ${healing.revivable.size} deleted before ingest finished, ${baseline.full ? "full" : `incremental, ${knownIds.size} known ids`})`,
  );
  emit({
    accountId,
    source,
    state: "running",
    message: "Reading",
  });

  const plan = listHarvestPlan(
    source,
    accountImportScope(source, account.sync),
  );
  const checkCollections = collectionCheckDue(
    plan,
    account.sync,
    baseline.full,
  );
  const bookmarkArgs = {
    knownIds: readAll ? [] : Array.from(knownIds),
  };
  const folderArgs = {
    knownIds: checkCollections ? [] : bookmarkArgs.knownIds,
  };
  const harvestOpts = {
    partition: partitionForAccount(accountId),
    onProgress: (p: { phase: "hydrate" | "scroll"; fresh: number }) => {
      if (signal.aborted) return;
      const message =
        p.phase === "hydrate" ? "Loading" : p.fresh > 0 ? "Found" : "Scanning";
      emit({ accountId, source, state: "running", message });
    },
  };
  const resume =
    baseline.full || continuing
      ? parseListResume(account.sync.resumeCursor, baseline.full)
      : null;
  const harvest: BookmarksHarvestResult = plan.collections
    ? await harvestFolders(plan.collections, folderArgs, harvestOpts)
    : plan.primary && resume?.kind !== "liked"
      ? withKnownEnd(
          await harvestTwitterBookmarks(
            { ...bookmarkArgs, ...resumeArgs("saved", resume) },
            harvestOpts,
          ),
        )
      : { ok: true, entries: [], captures: [], reachedEnd: true };
  if (signal.aborted) {
    ev.outcome = "aborted";
    return;
  }

  if (!harvest.ok) {
    await failRun(account, ev, "bookmarks", harvest);
    return;
  }

  /** Bookmarks can take long enough for Likes to be turned off before this list starts. */
  const latest = await getAccount(accountId);
  const bookmarksStop = plan.collections ? null : stoppedAt("saved", harvest);
  /** Bookmarks that ran out of requests leave none for Likes, which would hold back what was read. */
  const likes = bookmarksStop
    ? null
    : await harvestConfiguredTwitterLikes(
        latest ?? account,
        {
          aborted: signal.aborted,
          knownIds: readAll ? [] : Array.from(knownIds),
          partition: partitionForAccount(accountId),
          ...resumeArgs("liked", resume),
        },
        {
          harvestTwitterLikes: async (args, options) =>
            withKnownEnd(await harvestTwitterLikes(args, options)),
        },
      );
  /**
   * The connection dropped before this run read any of the rest of Likes, so it keeps the place for the next try.
   * Only a continued run does, because its tries run out; otherwise Likes that never load would hold back Bookmarks.
   */
  if (
    continuing &&
    !plan.collections &&
    resume?.kind === "liked" &&
    likes?.ok === false &&
    likes.reason === "timeout" &&
    walkUnanswered()
  ) {
    await failRun(account, ev, "Likes", likes);
    return;
  }
  const likesStart = resumeArgs("liked", resume).resumeCursor;
  const stop =
    bookmarksStop ?? (likes && stoppedAt("liked", likes, likesStart));
  /** A walk keeps what it read when the sign-in ends partway, so its result doesn't say so. */
  const turnedAway = walkTurnedAway();
  const gaps: Array<string> = [];
  if (likes && !likes.ok) {
    log.warn(`[pond sync:twitter] likes harvest failed: ${likes.reason}`);
    gaps.push(listGapNote("Likes", likes.reason));
  }
  const liked = likes?.ok ? likes : null;
  const entries = liked
    ? unionById(
        stampListKind(harvest.entries, "saved"),
        stampListKind(liked.entries, "liked"),
        (e) => e.tweetId,
        mergeEntryListKinds,
      )
    : stampListKind(harvest.entries, "saved");

  const collectionPass = plan.fileEveryCollection
    ? await walkEveryCollection("Folders", {
        list: () =>
          listSourceCollections(source, {
            partition: harvestOpts.partition,
          }),
        walk: async (folders) => {
          const walked = await harvestFolders(folders, folderArgs, harvestOpts);
          return walked.ok
            ? {
                ok: true,
                entries: walked.entries.map((e) => ({
                  sourceId: e.tweetId,
                  collectionIds: e.collectionIds,
                })),
                reachedEnd: walked.reachedEnd,
              }
            : walked;
        },
      })
    : NO_COLLECTION_PASS;
  if (collectionPass.gap) gaps.push(collectionPass.gap);

  const relisted = await mergeListKindsOntoExisting(
    source,
    entries.map((e) => ({
      sourceId: e.tweetId,
      listKinds: e.listKinds,
    })),
  );
  for (const id of relisted) knownIds.delete(id);

  if (repairLinks) {
    const repaired = await repairTweetLinks(entries);
    log.info(`[pond sync:twitter] restored links in ${repaired} posts`);
    await patchAccountSync(accountId, {
      tweetLinksRepairedAt: new Date().toISOString(),
    });
  }

  const fresh = entries.filter((e) => !knownIds.has(e.tweetId));
  const recovery = pickRecovery(
    entries,
    healing,
    { sourceId: (e) => e.tweetId, seed: buildTwitterBookmarkSeed },
    new Set(fresh.map((e) => e.tweetId)),
  );
  const unfinished = placeToKeep(stop, {
    full: baseline.full,
    continuing,
    fresh: fresh.length,
  });
  /** The place stays put while an older walk is still waiting to go on. */
  const keepsPlace =
    !continuing && !baseline.full && Boolean(account.sync.continuation);
  const resumeCursor = keepsPlace
    ? undefined
    : formatListResume(unfinished, baseline.full);
  const planNext = async (created: number) =>
    resumeCursor === undefined
      ? undefined
      : await planContinuation(source, account.sync, {
          cursor: resumeCursor,
          full: forceFull,
          continuing,
          created,
          turnedAway,
          first: entries[0]?.tweetId ?? null,
          reread: entries.length - fresh.length,
          known: Math.max(knownIds.size, baseline.total) + created,
        });
  const total = fresh.length + recovery.length;
  ev.harvest = {
    seen: entries.length,
    fresh: fresh.length,
    recovery: recovery.length,
  };
  const filing = [
    ...entries.map((e) => ({
      sourceId: e.tweetId,
      collectionIds: e.collectionIds,
    })),
    ...collectionPass.entries,
  ];
  const uncollected = uncollectedFiling(collectionPass, {
    readToEnd: checkCollections,
    fresh: fresh.map((e) => ({ sourceId: e.tweetId, listKinds: e.listKinds })),
  });
  if (total === 0) {
    await fileIntoFolders(
      account,
      filing,
      collectionPass.collections,
      uncollected,
    );
    const continuation = await planNext(0);
    if (unfinished) gaps.push(remainNote(continuation, baseline.full));
    const lastSyncedAt = await persistWatermark(accountId, {
      full: baseline.full && !unfinished,
      newestId: null,
      total: baseline.total,
      resumeCursor,
      continuation,
      collectionsChecked: checkCollections,
    });
    emit({
      accountId,
      source,
      state: "done",
      message: [...(unfinished ? [] : ["All caught up."]), ...gaps].join(" "),
      lastSyncedAt,
      lastError: null,
    });
    ev.outcome = "noop";
    ev.enqueue = { succeeded: 0, failed: 0 };
    return;
  }

  log.info(
    `[pond sync:twitter] enqueueing ${fresh.length} new + ${recovery.length} recover`,
  );
  emit({
    accountId,
    source,
    state: "running",
    message: "Queueing",
    progress: { current: 0, total },
  });

  const queue = [...fresh, ...recovery];
  const generationId = await createQueueGeneration({
    kind: "sync",
    source,
    scope: { accountId, total: queue.length },
  });
  const bulk = await enqueue(
    queue.map((entry) => {
      const item: EnqueueItem = { url: entry.url };
      const seed = buildTwitterBookmarkSeed(entry);
      if (seed) item.seed = seed;
      if (entry.listKinds) item.listKinds = entry.listKinds;
      return item;
    }),
    {
      trigger: "sync:twitter",
      accountId,
      generationId,
      storeOldestFirst: !baseline.full,
    },
  ).finally(() => releaseQueueGeneration(generationId));
  const succeeded = bulk.created + bulk.existing;
  ev.enqueue = { succeeded, failed: bulk.failed };
  forgetRevivedDeletions(db, source);
  if (signal.aborted) {
    ev.outcome = "aborted";
    return;
  }
  await fileIntoFolders(
    account,
    filing,
    collectionPass.collections,
    uncollected,
  );

  const continuation = await planNext(bulk.created);
  if (unfinished) gaps.push(remainNote(continuation, baseline.full));
  const lastSyncedAt = await persistWatermark(accountId, {
    full: baseline.full && !unfinished,
    newestId: resume ? null : (fresh[0]?.tweetId ?? null),
    total: baseline.total + bulk.created,
    resumeCursor,
    continuation,
    collectionsChecked: checkCollections,
  });
  emit({
    accountId,
    source,
    state: "done",
    message: [
      recovery.length > 0
        ? `Queued ${fresh.length} new + recovered ${recovery.length}.`
        : `Queued ${succeeded} bookmark${succeeded === 1 ? "" : "s"} for ingest.`,
      ...gaps,
    ].join(" "),
    progress: { current: total, total },
    lastSyncedAt,
    lastError: null,
  });
}

/** Ends a run that couldn't read its list. The stored place stays as it was. */
async function failRun(
  { id: accountId, source }: ConnectedAccount,
  ev: SyncRunEvent,
  list: "bookmarks" | "Likes",
  failure: Extract<BookmarksHarvestResult, { ok: false }>,
): Promise<void> {
  if (failure.reason === "auth_required") {
    await patchAccountSync(accountId, { lastError: "auth_required" });
    emit({
      accountId,
      source,
      state: "auth_required",
      message: "Sign in to Twitter to enable background sync.",
      lastError: "auth_required",
    });
    ev.outcome = "auth_required";
    return;
  }
  if (failure.reason === "rate_limited") {
    const waitMin = failure.retryAfterSec
      ? Math.max(1, Math.round(failure.retryAfterSec / 60))
      : null;
    await patchAccountSync(accountId, { lastError: "rate_limited" });
    emit({
      accountId,
      source,
      state: "paused",
      message: waitMin
        ? `Twitter asked us to slow down. Paused ~${waitMin} min to protect your account.`
        : "Twitter asked us to slow down. Paused to protect your account.",
      lastError: "rate_limited",
    });
    ev.outcome = "rate_limited";
    return;
  }
  await patchAccountSync(accountId, { lastError: failure.reason });
  emit({
    accountId,
    source,
    state: "error",
    message: `Couldn't read ${list}: ${failure.reason}.`,
    lastError: failure.reason,
  });
  ev.outcome = "error";
  ev.error = { name: "HarvestError", message: failure.reason };
}

/** Walks folders one at a time; a missing folder is skipped, while a sign-out or rate limit stops the run. */
async function harvestFolders(
  folders: ReadonlyArray<{ id: string }>,
  args: BookmarksHarvestArgs,
  opts: Parameters<typeof harvestTwitterBookmarkFolder>[2],
): Promise<BookmarksHarvestResult> {
  const entries = new Map<
    string,
    Extract<BookmarksHarvestResult, { ok: true }>["entries"][number]
  >();
  const captures: Extract<BookmarksHarvestResult, { ok: true }>["captures"] =
    [];
  let reachedEnd = true;
  let failed: Extract<BookmarksHarvestResult, { ok: false }> | null = null;
  for (const folder of folders) {
    const result = await harvestTwitterBookmarkFolder(folder.id, args, opts);
    if (!result.ok) {
      if (
        result.reason === "auth_required" ||
        result.reason === "rate_limited"
      ) {
        return result;
      }
      log.warn(
        `[pond sync:twitter] bookmark folder ${folder.id} failed: ${result.reason}`,
      );
      failed = result;
      reachedEnd = false;
      continue;
    }
    for (const entry of result.entries) {
      addCollectionEntry(entries, entry.tweetId, entry, folder.id);
    }
    captures.push(...result.captures);
    reachedEnd &&= result.reachedEnd;
  }
  if (failed && entries.size === 0) return failed;
  return { ok: true, entries: [...entries.values()], captures, reachedEnd };
}
