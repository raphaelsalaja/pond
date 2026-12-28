import type { Prefs } from "@pond/schema/db";
import type Database from "better-sqlite3";
import log from "electron-log/main.js";
import { z } from "zod";
import { textEmbeddingVersion } from "../../../shared/embeddings";
import { enrichmentRestMs } from "../../../shared/machine-pace";
import type { MachinePace } from "../../../shared/machine-pace";
import type { WireSyncAction } from "../../../shared/wire";
import type { Db } from "../../db";
import { readEmbeddingDocument, recordTextEmbedding } from "../embedding-input";
import { readLibraryTextVector, vectorSlot } from "./library-vector";
import {
  nextTextEmbeddingIds,
  runTextEmbeddingBatch,
} from "./text-embedding-batch";
import type { TextEmbeddingBatchDeps } from "./text-embedding-batch";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;
/**
 * A Save that just changed is left this long. A window adds a caption, the text in an image and
 * a transcript one after another, and each would otherwise build the vector again.
 */
const SETTLE_MS = 15_000;
/**
 * A Save another computer changed is left this long. That computer is likely building its
 * vector, and taking it saves the work and keeps two computers from writing the file at once.
 */
const SYNCED_SETTLE_MS = 90_000;
/**
 * Where nothing reports a vector arriving, Saves left for another computer are looked at again
 * after this long, then half as often each time nothing came, down to `MAX_RECHECK_MS`.
 */
const FIRST_RECHECK_MS = 10 * 60_000;
const MAX_RECHECK_MS = 6 * 60 * 60_000;
/** A model that can't be downloaded or opened is tried again this often, not once for every Save. */
const FAILING_RETRY_MS = 5 * 60_000;
/** A Save that keeps failing is tried again less and less often, never more rarely than this. */
const MAX_RETRY_MS = 60 * 60_000;
/** SQLite takes a bounded number of values in one statement. */
const QUEUED_PAGE = 200;

export interface TextEmbeddingWorkerDeps {
  /** Whether the model runs in the main process on this computer. */
  runsHere: boolean;
  /** Whether the Library's watcher reports a vector file arriving. It can't on Linux. */
  watches: boolean;
  getDb(): Promise<Db>;
  getPrefs(): Promise<Prefs>;
  subscribePrefs(listener: (prefs: Prefs) => void): () => void;
  embed(title: string | null, text: string): Promise<Array<number>>;
  /** Tells windows a Save has a vector. The vector itself stays in the main process. */
  announce(action: WireSyncAction): void;
  /** No window is needed, so none is counted as hidden or unfocused. */
  pace(): MachinePace;
  /** Runs one tick, so its time on the main thread is charged to this work. */
  run?(tick: () => Promise<void>): void;
}

export interface TextEmbeddingWorker {
  start(): void;
  stop(): void;
  /**
   * One Save may need a vector. `changed`: its words changed here, so it is embedded once left
   * alone a moment. `synced`: another computer changed it, so that computer's vector is given
   * time to arrive. `vector`: a vector for it arrived in the Library.
   */
  kick(saveId: string, why?: TextEmbeddingKick): void;
  /** Looks at every Save again, for a model, a setting or many Saves that changed at once. */
  restart(): void;
}

export type TextEmbeddingKick = "changed" | "synced" | "vector";

const KICK_WAIT_MS: Record<TextEmbeddingKick, number> = {
  changed: SETTLE_MS,
  synced: SYNCED_SETTLE_MS,
  vector: KICK_DELAY_MS,
};

/** The Library chooses search by meaning. Every computer that opens it wants its vectors. */
function wants(prefs: Prefs): boolean {
  return prefs.ai.semanticSearch === true;
}

/** Each computer chooses whether it builds vectors. One that doesn't still takes the Library's. */
function builds(prefs: Prefs): boolean {
  return prefs.system.processOnThisDevice;
}

/** Search by meaning turned on, or this computer starting to build, both leave Saves to look at. */
function choice(prefs: Prefs): string {
  return `${wants(prefs)}:${builds(prefs)}`;
}

function ingestRunning(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1")
      .get() !== undefined
  );
}

const IdRowSchema = z.object({ id: z.string() });

interface QueuedSave {
  /** When the Save may be looked at. */
  due: number;
  /** How often it has failed since it last changed. */
  failures: number;
}

/**
 * The queued Saves whose turn has come and that still need a vector. They stay queued until the
 * batch reports each one done, so a batch that stops or fails part way loses none of them. A
 * Save that needs nothing leaves the queue here.
 */
function dueQueued(
  sqlite: Database.Database,
  queued: Map<string, QueuedSave>,
  model: string,
  now: number,
  limit: number,
): Array<string> {
  const due = [...queued]
    .flatMap(([id, save]) => (save.due <= now ? [id] : []))
    .sort();
  const taken: Array<string> = [];
  for (let at = 0; at < due.length && taken.length < limit; at += QUEUED_PAGE) {
    const page = due.slice(at, at + QUEUED_PAGE);
    const rows = sqlite
      .prepare(
        `SELECT id FROM saves
        WHERE id IN (${page.map(() => "?").join(", ")})
          AND status = 'complete' AND deleted_at IS NULL
          AND (embedding_model IS NOT ? OR embedding_input IS NULL)
        ORDER BY id`,
      )
      .all(...page, model);
    const needing = new Set(
      z
        .array(IdRowSchema)
        .parse(rows)
        .map((row) => row.id),
    );
    for (const id of page) {
      if (!needing.has(id)) queued.delete(id);
      else if (taken.length < limit) taken.push(id);
    }
  }
  return taken;
}

/**
 * Builds Save text vectors in the main process, so a hidden Pond or a server indexes without a
 * window. It passes over the whole Library once, then only looks at Saves that change. A vector
 * another computer left in the Library is taken as it is, also where this computer builds none.
 */
export function createTextEmbeddingWorker(
  deps: TextEmbeddingWorkerDeps,
): TextEmbeddingWorker {
  let started = false;
  let running = false;
  let rerun = false;
  /** Where the pass over the whole Library has reached, or null once it has seen every Save. */
  let cursor: string | null = "";
  /** Saves that changed since, looked at before the pass goes on, and Saves to try again. */
  const queued = new Map<string, QueuedSave>();
  let timer: NodeJS.Timeout | null = null;
  let dueAt = 0;
  let detachPrefs: (() => void) | null = null;
  let wanted: string | null = null;
  /** Saves this pass left for another computer to build, and how many vectors it stored. */
  let waiting = 0;
  let stored = 0;
  let recheckMs = FIRST_RECHECK_MS;
  /** When the Saves left for another computer are looked at again, where no watcher reports them. */
  let recheckAt: number | null = null;

  function announce(id: string, model: string, input: string | null): void {
    deps.announce({
      id: 0,
      batchId: null,
      modelName: "save",
      modelId: id,
      action: "U",
      data: { embeddingModel: model, embeddingInput: input },
      actor: "system",
      actorReason: "text-embedding",
      createdAt: Date.now(),
    });
  }

  /**
   * The pass has seen every Save. Where a watcher reports vectors arriving, the Saves left for
   * another computer wait for that. Elsewhere they are looked at again, less often each time
   * nothing came, so a Save no computer can embed doesn't keep the whole Library being walked.
   */
  function passEnded(): void {
    recheckMs = stored > 0 ? FIRST_RECHECK_MS : recheckMs;
    if (waiting > 0 && !deps.watches) {
      recheckAt = Date.now() + recheckMs;
      schedule(recheckMs);
      if (stored === 0) recheckMs = Math.min(MAX_RECHECK_MS, recheckMs * 2);
    }
    waiting = 0;
    stored = 0;
  }

  /** The sooner of two waits wins, so a Save that changes is never held behind a long one. */
  function schedule(delay: number): void {
    if (!started) return;
    const due = Date.now() + delay;
    if (timer) {
      if (due >= dueAt) return;
      clearTimeout(timer);
    }
    dueAt = due;
    timer = setTimeout(() => {
      timer = null;
      if (deps.run) deps.run(tick);
      else void tick();
    }, delay);
    timer.unref?.();
  }

  /** Wakes the worker for the queued Save whose turn comes first, or for the next look at waiting Saves. */
  function scheduleQueued(): void {
    let first = recheckAt ?? Number.POSITIVE_INFINITY;
    for (const save of queued.values()) first = Math.min(first, save.due);
    if (first === Number.POSITIVE_INFINITY) return;
    schedule(Math.max(BATCH_GAP_MS, first - Date.now()));
  }

  function anyDue(): boolean {
    const now = Date.now();
    for (const save of queued.values()) if (save.due <= now) return true;
    return false;
  }

  /**
   * Whether the Save was queued after this batch began. Its words may have changed while its
   * vector was being built, so that turn is still owed whatever the batch made of the Save.
   */
  function kickedSince(id: string, batchStartedAt: number): boolean {
    const entry = queued.get(id);
    return entry !== undefined && entry.due > batchStartedAt;
  }

  /** A Save that failed is tried again by itself, later each time, whether a pass or the queue found it. */
  function retryLater(id: string): void {
    const failures = (queued.get(id)?.failures ?? 0) + 1;
    queued.set(id, {
      due:
        Date.now() +
        Math.min(MAX_RETRY_MS, FAILING_RETRY_MS * 2 ** (failures - 1)),
      failures,
    });
  }

  function hot(): boolean {
    const { thermal } = deps.pace();
    return thermal === "serious" || thermal === "critical";
  }

  function batchDeps(
    db: Db,
    model: string,
    embeds: boolean,
    batchStartedAt: number,
  ): Omit<TextEmbeddingBatchDeps, "next"> {
    const batch: Omit<TextEmbeddingBatchDeps, "next"> = {
      read: (id) => readEmbeddingDocument(db, id),
      async held(id) {
        const slot = vectorSlot(db, id);
        return slot ? readLibraryTextVector(slot) : null;
      },
      async adopt(id, held, document) {
        /** The document text is part of this fingerprint, so a vector built before a PDF was read is not taken back. */
        if (held.model !== model || held.input !== document.content) {
          return false;
        }
        const result = await recordTextEmbedding(db, {
          id,
          embedding: held.vector,
          embeddingModel: model,
          embeddingInput: document.input,
          fromLibrary: true,
        });
        if (result.written) announce(id, model, result.embeddingInput);
        return true;
      },
      async record(id, embedding, embeddingInput, content) {
        const result = await recordTextEmbedding(db, {
          id,
          embedding,
          embeddingModel: model,
          embeddingInput,
          content,
        });
        if (result.written) announce(id, model, result.embeddingInput);
      },
      shouldStop: () => !started || hot(),
      closing: () => !started,
      onDone(id) {
        if (!kickedSince(id, batchStartedAt)) queued.delete(id);
      },
      /** A vector that arrives puts the Save back on the queue. */
      onWaiting(id) {
        if (!kickedSince(id, batchStartedAt)) queued.delete(id);
      },
      onError(id, cause) {
        log.warn("[pond text embedding] Save failed", id, cause);
        if (!kickedSince(id, batchStartedAt)) retryLater(id);
      },
    };
    if (embeds) batch.embed = (title, text) => deps.embed(title, text);
    return batch;
  }

  async function tick(): Promise<void> {
    if (!started) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    rerun = false;
    try {
      const prefs = await deps.getPrefs();
      if (!wants(prefs)) {
        /** Switching it back on looks at every Save again, so nothing has to be remembered. */
        queued.clear();
        return;
      }
      const embeds = deps.runsHere && builds(prefs);
      const db = await deps.getDb();
      const sqlite = db.$raw;
      if (hot() || ingestRunning(sqlite)) {
        schedule(PAUSE_POLL_MS);
        return;
      }
      const model = textEmbeddingVersion();
      const startedAt = Date.now();
      const fromQueue = anyDue();
      if (cursor === null && recheckAt !== null && Date.now() >= recheckAt) {
        recheckAt = null;
        cursor = "";
      }
      const from = cursor;
      if (!fromQueue && from === null) {
        scheduleQueued();
        return;
      }
      const result = await runTextEmbeddingBatch(from ?? "", {
        ...batchDeps(db, model, embeds, startedAt),
        next: (after, limit) =>
          fromQueue
            ? dueQueued(sqlite, queued, model, Date.now(), limit)
            : nextTextEmbeddingIds(sqlite, model, after, limit),
      });
      if (!started) return;
      if (result.state === "idle") {
        if (!fromQueue) {
          cursor = null;
          passEnded();
        }
        if (anyDue() || cursor !== null) schedule(BATCH_GAP_MS);
        else scheduleQueued();
        return;
      }
      stored += result.count;
      if (result.state === "embedded") waiting += result.waiting;
      /** A full pass asked for meanwhile starts over, so this batch's place is dropped. */
      if (!fromQueue && cursor === from) cursor = result.after;
      if (result.state === "failing") {
        schedule(FAILING_RETRY_MS);
        return;
      }
      if (result.state === "stopped") {
        schedule(PAUSE_POLL_MS);
        return;
      }
      schedule(
        Math.max(
          BATCH_GAP_MS,
          enrichmentRestMs(Date.now() - startedAt, deps.pace()),
        ),
      );
    } catch (error) {
      log.warn("[pond text embedding] batch failed", error);
      schedule(PAUSE_POLL_MS);
    } finally {
      running = false;
      if (rerun) schedule(BATCH_GAP_MS);
    }
  }

  function restart(): void {
    if (!started) return;
    cursor = "";
    waiting = 0;
    stored = 0;
    recheckMs = FIRST_RECHECK_MS;
    recheckAt = null;
    schedule(KICK_DELAY_MS);
  }

  return {
    start() {
      if (started) return;
      started = true;
      cursor = "";
      waiting = 0;
      stored = 0;
      recheckMs = FIRST_RECHECK_MS;
      recheckAt = null;
      wanted = null;
      detachPrefs = deps.subscribePrefs((prefs) => {
        const next = choice(prefs);
        if (wanted !== null && next !== wanted && wants(prefs)) restart();
        wanted = next;
      });
      void deps.getPrefs().then((prefs) => {
        wanted ??= choice(prefs);
      });
      schedule(KICK_DELAY_MS);
    },
    stop() {
      started = false;
      if (timer) clearTimeout(timer);
      timer = null;
      queued.clear();
      detachPrefs?.();
      detachPrefs = null;
    },
    kick(saveId, why = "changed") {
      if (!started) return;
      queued.set(saveId, {
        due: Date.now() + KICK_WAIT_MS[why],
        failures: 0,
      });
      scheduleQueued();
    },
    restart,
  };
}
