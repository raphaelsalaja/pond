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
import { readLibraryTextVector } from "./library-vector";
import {
  nextTextEmbeddingIds,
  runTextEmbeddingBatch,
} from "./text-embedding-batch";
import type { TextEmbeddingBatchDeps } from "./text-embedding-batch";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;
/** A model that can't be downloaded or opened is tried again this often, not once for every Save. */
const FAILING_RETRY_MS = 5 * 60_000;
/** Saves left for another computer are looked at again this often, where no watcher reports their vectors arriving. */
const WAITING_RECHECK_MS = 10 * 60_000;
/** SQLite takes a bounded number of values in one statement. */
const QUEUED_PAGE = 200;

export interface TextEmbeddingWorkerDeps {
  /** Whether the model runs in the main process on this computer. */
  runsHere: boolean;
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
  /** One Save's words may have changed. The worker wakes, embeds it, and goes back to sleep. */
  kick(saveId: string): void;
  /** Looks at every Save again, for a model, a setting or many Saves that changed at once. */
  restart(): void;
}

/** The Library chooses search by meaning. Every computer that opens it wants its vectors. */
function wants(prefs: Prefs): boolean {
  return prefs.ai.semanticSearch === true;
}

/** Search by meaning turned on, or this computer starting to build, both leave Saves to look at. */
function choice(prefs: Prefs): string {
  return `${wants(prefs)}:${builds(prefs)}`;
}

/** Each computer chooses whether it builds vectors. One that doesn't still takes the Library's. */
function builds(prefs: Prefs): boolean {
  return prefs.system.processOnThisDevice;
}

function ingestRunning(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1")
      .get() !== undefined
  );
}

const IdRowSchema = z.object({ id: z.string() });

/** The queued Saves that still need a vector, taken off the queue. */
function takeQueued(
  sqlite: Database.Database,
  queued: Set<string>,
  model: string,
  limit: number,
): Array<string> {
  const taken: Array<string> = [];
  while (taken.length < limit && queued.size > 0) {
    const page = [...queued].slice(0, QUEUED_PAGE);
    for (const id of page) queued.delete(id);
    const rows = sqlite
      .prepare(
        `SELECT id FROM saves
        WHERE id IN (${page.map(() => "?").join(", ")})
          AND status = 'complete' AND deleted_at IS NULL
          AND (embedding_model IS NOT ? OR embedding_input IS NULL)
        ORDER BY id`,
      )
      .all(...page, model);
    for (const { id } of z.array(IdRowSchema).parse(rows)) {
      if (taken.length < limit) taken.push(id);
      else queued.add(id);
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
  /** Saves that changed since, looked at before the pass goes on. */
  const queued = new Set<string>();
  /** Saves this computer left for another to build, since the last look at every Save. */
  let waiting = 0;
  let timer: NodeJS.Timeout | null = null;
  let dueAt = 0;
  let detachPrefs: (() => void) | null = null;
  let wanted: string | null = null;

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

  function hot(): boolean {
    const { thermal } = deps.pace();
    return thermal === "serious" || thermal === "critical";
  }

  function batchDeps(
    db: Db,
    model: string,
    embeds: boolean,
  ): Omit<TextEmbeddingBatchDeps, "next"> {
    const batch: Omit<TextEmbeddingBatchDeps, "next"> = {
      read: (id) => readEmbeddingDocument(db, id),
      async adopt(id, input) {
        const held = await readLibraryTextVector(id);
        if (held?.model !== model || held.input !== input) return false;
        const result = await recordTextEmbedding(db, {
          id,
          embedding: held.vector,
          embeddingModel: model,
          embeddingInput: input,
          fromLibrary: true,
        });
        if (result.written) announce(id, model, result.embeddingInput);
        return true;
      },
      async record(id, embedding, embeddingInput) {
        const result = await recordTextEmbedding(db, {
          id,
          embedding,
          embeddingModel: model,
          embeddingInput,
        });
        if (result.written) announce(id, model, result.embeddingInput);
      },
      shouldStop: () => !started || hot(),
      closing: () => !started,
      onError: (id, cause) =>
        log.warn("[pond text embedding] Save failed", id, cause),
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
      if (!wants(prefs)) return;
      const embeds = deps.runsHere && builds(prefs);
      const db = await deps.getDb();
      const sqlite = db.$raw;
      if (hot() || ingestRunning(sqlite)) {
        schedule(PAUSE_POLL_MS);
        return;
      }
      const model = textEmbeddingVersion();
      const startedAt = Date.now();
      const fromQueue = queued.size > 0;
      const from = cursor;
      if (!fromQueue && from === null) return;
      const result = await runTextEmbeddingBatch(from ?? "", {
        ...batchDeps(db, model, embeds),
        next: (after, limit) =>
          fromQueue
            ? takeQueued(sqlite, queued, model, limit)
            : nextTextEmbeddingIds(sqlite, model, after, limit),
      });
      if (!started) return;
      if (result.state === "idle") {
        if (!fromQueue) cursor = null;
        if (queued.size > 0 || cursor !== null) {
          schedule(BATCH_GAP_MS);
        } else if (waiting > 0) {
          waiting = 0;
          cursor = "";
          schedule(WAITING_RECHECK_MS);
        }
        return;
      }
      if (result.state === "embedded") waiting += result.waiting;
      /** A full pass asked for meanwhile starts over, so this batch's place is dropped. */
      if (!fromQueue && cursor === from) cursor = result.after;
      if (result.state === "failing") {
        /** Saves taken off the queue are found again by a pass. */
        if (fromQueue) cursor = "";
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
    schedule(KICK_DELAY_MS);
  }

  return {
    start() {
      if (started) return;
      started = true;
      cursor = "";
      waiting = 0;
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
    kick(saveId) {
      if (!started) return;
      queued.add(saveId);
      schedule(KICK_DELAY_MS);
    },
    restart,
  };
}
