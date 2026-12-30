import type { Save } from "@pond/schema/db";
import { saves } from "@pond/schema/db";
import { desc, eq, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import type {
  MediaWarmFailure,
  MediaWarmSnapshot,
} from "../../../shared/library-health-contracts";
import type {
  MediaIndexPauseReason,
  MediaIndexStatus,
} from "../../../shared/media-index";
import { labelWork } from "../../lib/main-thread-work";
import type { OpenLibrary } from "../open-library";
import { mediaWarmCandidates } from "./candidates";
import type { MediaWarmCandidate } from "./candidates";

const PAUSE_POLL_MS = 1000;
const MAX_INFLIGHT = 2;
const SCAN_PAGE_SIZE = 100;
const initialStatus: MediaIndexStatus = {
  state: "idle",
  prepared: 0,
  remaining: 0,
  currentTitle: null,
  pauseReason: null,
  lastError: null,
};

type CandidateSave = Pick<
  Save,
  | "id"
  | "title"
  | "status"
  | "files"
  | "source"
  | "url"
  | "blurhash"
  | "coverIndex"
>;

export interface LibraryMediaWarmerDeps {
  /** The Library whose posters and blurhashes this warmer makes, for as long as it runs. */
  library: Pick<OpenLibrary, "db">;
  /** Why the work should wait: the computer is busy, hot or on battery. Null when it can run. */
  pauseReason(): MediaIndexPauseReason | null;
  ensurePoster(saveId: string): Promise<void>;
  writeBlurhash(save: CandidateSave): Promise<void>;
}

export interface LibraryMediaWarmer {
  /** Looks through the Library from its newest Save and prepares what is missing. */
  start(): void;
  /** Power or heat changed: look again at whether the work can run. */
  kick(): void;
  snapshot(): MediaWarmSnapshot;
  /** Prepares these Saves again now, outside idle-time pacing, because someone asked. */
  retry(saveIds: ReadonlyArray<string>): Promise<number>;
  /** Ends the warmer. Work under way finishes its current step and starts nothing more. */
  stop(): void;
}

function failureKey(candidate: Pick<MediaWarmCandidate, "kind" | "saveId">) {
  return `${candidate.kind}:${candidate.saveId}`;
}

/** What Library health shows for a Library no warmer is running in. */
export function idleMediaWarmSnapshot(): MediaWarmSnapshot {
  return {
    ...initialStatus,
    pendingPosters: 0,
    activeSaveIds: [],
    discovering: false,
    failures: [],
  };
}

/**
 * Prepares one Library's posters and blurhashes in the background. Its queue, progress
 * and failures are its own, so two Libraries never share them, and it reads the Saves
 * of the Library it was made for, whichever Library the window shows by then.
 */
export function createLibraryMediaWarmer(
  deps: LibraryMediaWarmerDeps,
): LibraryMediaWarmer {
  const { db } = deps.library;
  let status = initialStatus;
  let candidates: Array<MediaWarmCandidate> = [];
  let timer: NodeJS.Timeout | null = null;
  let started = false;
  let stopped = false;
  const failed = new Map<string, MediaWarmFailure>();
  const active = new Map<string, MediaWarmCandidate>();
  let activeJobs = 0;
  let scanCursor: { savedAt: number; id: string } | null = null;
  let scanComplete = false;
  let loadingPage = false;

  function publish(patch: Partial<MediaIndexStatus>): void {
    const next = { ...status, ...patch };
    if (JSON.stringify(next) === JSON.stringify(status)) return;
    status = next;
  }

  function fail(cause: unknown): void {
    const message = cause instanceof Error ? cause.message : String(cause);
    log.warn("[pond media-index] failed to start", cause);
    publish({ state: "error", lastError: message, currentTitle: null });
  }

  function schedule(delay: number): void {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void labelWork("media-warm", tick);
    }, delay);
    timer.unref?.();
  }

  function kick(): void {
    if (started && (!scanComplete || candidates.length > 0)) schedule(0);
  }

  function readCandidateSave(saveId: string): CandidateSave | null {
    return (
      db
        .select({
          id: saves.id,
          title: saves.title,
          status: saves.status,
          files: saves.files,
          source: saves.source,
          url: saves.url,
          blurhash: saves.blurhash,
          coverIndex: saves.coverIndex,
        })
        .from(saves)
        .where(eq(saves.id, saveId))
        .get() ?? null
    );
  }

  async function loadCandidatePage(): Promise<void> {
    const after = scanCursor
      ? sql`(${saves.savedAt}, ${saves.id}) < (${scanCursor.savedAt}, ${scanCursor.id})`
      : undefined;
    const rows = await db
      .select({
        id: saves.id,
        title: saves.title,
        status: saves.status,
        files: saves.files,
        source: saves.source,
        url: saves.url,
        blurhash: saves.blurhash,
        coverIndex: saves.coverIndex,
        savedAt: saves.savedAt,
      })
      .from(saves)
      .where(after)
      .orderBy(desc(saves.savedAt), desc(saves.id))
      .limit(SCAN_PAGE_SIZE + 1);
    if (stopped) return;
    const page = rows.slice(0, SCAN_PAGE_SIZE);
    const last = page.at(-1);
    scanCursor = last
      ? { savedAt: last.savedAt.getTime(), id: last.id }
      : scanCursor;
    scanComplete = rows.length <= SCAN_PAGE_SIZE;
    const discovered = page.flatMap((save) => mediaWarmCandidates(save));
    candidates.push(...discovered);
    if (discovered.length > 0) {
      publish({ remaining: status.remaining + discovered.length });
    }
  }

  /**
   * The poster and blurhash writers work on the open Library, which is this warmer's
   * for as long as it isn't stopped. A stopped warmer's Library may be closed, and
   * another may be open in its place, so it asks for nothing more.
   */
  async function processCandidate(
    candidate: MediaWarmCandidate,
  ): Promise<void> {
    if (stopped) return;
    if (candidate.kind === "poster") {
      await deps.ensurePoster(candidate.saveId);
      if (stopped) return;
      const refreshed = readCandidateSave(candidate.saveId);
      if (!refreshed) return;
      /** A poster ensure-poster kept still looks repairable; queueing it again would loop. */
      const next = mediaWarmCandidates(refreshed).filter(
        (c) => c.kind !== "poster",
      );
      if (next.length > 0) {
        candidates.unshift(...next);
        publish({ remaining: status.remaining + next.length });
      }
      return;
    }
    const save = readCandidateSave(candidate.saveId);
    if (!save) return;
    await deps.writeBlurhash(save);
  }

  async function attempt(candidate: MediaWarmCandidate): Promise<void> {
    active.set(failureKey(candidate), candidate);
    try {
      await processCandidate(candidate);
      failed.delete(failureKey(candidate));
    } catch (error) {
      log.warn("[pond media-index] candidate failed", candidate.saveId, error);
      failed.set(failureKey(candidate), {
        saveId: candidate.saveId,
        title: candidate.title,
        kind: candidate.kind,
        error: error instanceof Error ? error.message : String(error),
        at: Date.now(),
      });
      throw error;
    } finally {
      active.delete(failureKey(candidate));
    }
  }

  async function processOne(candidate: MediaWarmCandidate): Promise<void> {
    publish({
      state: "indexing",
      currentTitle: candidate.title,
      pauseReason: null,
    });
    try {
      await attempt(candidate);
      publish({
        prepared: status.prepared + 1,
        remaining: Math.max(0, status.remaining - 1),
        currentTitle: activeJobs <= 1 ? null : status.currentTitle,
      });
    } catch (error) {
      publish({
        lastError: error instanceof Error ? error.message : String(error),
        remaining: Math.max(0, status.remaining - 1),
        currentTitle: activeJobs <= 1 ? null : status.currentTitle,
      });
    } finally {
      activeJobs -= 1;
    }
    schedule(0);
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    const reason = deps.pauseReason();
    if (reason) {
      publish({
        state: "paused-system",
        currentTitle: null,
        pauseReason: reason,
      });
      schedule(PAUSE_POLL_MS);
      return;
    }

    if (candidates.length === 0 && !scanComplete) {
      if (loadingPage) return;
      loadingPage = true;
      try {
        await loadCandidatePage();
      } catch (error) {
        fail(error);
        return;
      } finally {
        loadingPage = false;
      }
      if (stopped) return;
      if (candidates.length === 0 && !scanComplete) {
        schedule(0);
        return;
      }
    }

    if (candidates.length === 0) {
      if (activeJobs > 0) return;
      publish({
        state: failed.size > 0 ? "error" : "complete",
        currentTitle: null,
        pauseReason: null,
        remaining: failed.size,
      });
      return;
    }

    while (activeJobs < MAX_INFLIGHT) {
      const candidate = candidates.shift();
      if (!candidate) break;
      activeJobs += 1;
      void processOne(candidate);
    }
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      schedule(0);
    },
    kick,
    snapshot() {
      return {
        ...status,
        pendingPosters: candidates.filter((c) => c.kind === "poster").length,
        activeSaveIds: [...new Set([...active.values()].map((c) => c.saveId))],
        discovering: started && !stopped && !scanComplete,
        failures: [...failed.values()].sort((a, b) => b.at - a.at),
      };
    },
    async retry(saveIds) {
      const queued: Array<MediaWarmCandidate> = [];
      for (const saveId of new Set(saveIds)) {
        const save = readCandidateSave(saveId);
        if (!save) continue;
        for (const [key, failure] of failed) {
          if (failure.saveId === saveId) failed.delete(key);
        }
        candidates = candidates.filter((c) => c.saveId !== saveId);
        queued.push(...mediaWarmCandidates(save));
      }
      void (async () => {
        for (const candidate of queued) {
          await attempt(candidate).catch(() => {});
        }
        kick();
      })();
      return queued.length;
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
