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

/** The Library chooses search by meaning, and each computer chooses whether it prepares Saves. */
function wants(prefs: Prefs): boolean {
  return prefs.ai.semanticSearch === true && prefs.system.processOnThisDevice;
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
 * window. It passes over the whole Library once, then only looks at Saves that change.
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
  let timer: NodeJS.Timeout | null = null;
  let detachPrefs: (() => void) | null = null;
  let wanted: boolean | null = null;

  function schedule(delay: number): void {
    if (!started || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (deps.run) deps.run(tick);
      else void tick();
    }, delay);
    timer.unref?.();
  }

  function hot(): boolean {
    const { thermal } = deps.pace();
    return thermal === "serious" || thermal === "critical";
  }

  function batchDeps(
    db: Db,
    model: string,
  ): Omit<TextEmbeddingBatchDeps, "next"> {
    return {
      read: (id) => readEmbeddingDocument(db, id),
      embed: (title, text) => deps.embed(title, text),
      async record(id, embedding, embeddingInput) {
        const result = await recordTextEmbedding(db, {
          id,
          embedding,
          embeddingModel: model,
          embeddingInput,
        });
        if (!result.written) return;
        deps.announce({
          id: 0,
          batchId: null,
          modelName: "save",
          modelId: id,
          action: "U",
          data: {
            embeddingModel: model,
            embeddingInput: result.embeddingInput,
          },
          actor: "system",
          actorReason: "text-embedding",
          createdAt: Date.now(),
        });
      },
      shouldStop: () => !started || hot(),
      closing: () => !started,
      onError: (id, cause) =>
        log.warn("[pond text embedding] Save failed", id, cause),
    };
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
      if (!deps.runsHere || !wants(await deps.getPrefs())) return;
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
        ...batchDeps(db, model),
        next: (after, limit) =>
          fromQueue
            ? takeQueued(sqlite, queued, model, limit)
            : nextTextEmbeddingIds(sqlite, model, after, limit),
      });
      if (!started) return;
      if (result.state === "idle") {
        if (!fromQueue) cursor = null;
        if (queued.size > 0 || cursor !== null) schedule(BATCH_GAP_MS);
        return;
      }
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
    schedule(KICK_DELAY_MS);
  }

  return {
    start() {
      if (started) return;
      started = true;
      cursor = "";
      wanted = null;
      detachPrefs = deps.subscribePrefs((prefs) => {
        const next = wants(prefs);
        if (next && wanted === false) restart();
        wanted = next;
      });
      void deps.getPrefs().then((prefs) => {
        wanted ??= wants(prefs);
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
