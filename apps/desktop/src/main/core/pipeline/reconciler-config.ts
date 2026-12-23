import type { Op, Source, Task } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import type { ReportDownloadActivity } from "@shared/download-activity";
import { DownloadRequestSchema } from "@shared/downloader-contracts";
import { z } from "zod";
import { TaskPayloadSchema } from "./priority";

export const POLL_INTERVAL_MS = 5000;
export const MAX_GLOBAL_INFLIGHT = 10;
/** Leaves room for what you ask for yourself, however long the background queue is. */
export const MAX_BACKGROUND_INFLIGHT = 8;
export const MAX_INTERACTIVE_INFLIGHT = 4;
/** Requests to one Source wait out its pace one after another, so more of them would only hold idle slots. */
export const MAX_REQUESTS_PER_SOURCE = 2;
export const PER_OP_CONCURRENCY = {
  harvest_metadata: 4,
  capture_tweet: 2,
  render_text_cover: 2,
  fetch_blobs: 4,
  archive_page: 1,
  fetch_video_ytdlp: 2,
  ensure_poster: 3,
  fetch_avatar: 4,
  finalize: 3,
} satisfies Record<Op, number>;

export { TASK_WATCHDOG_MS } from "./task-timeouts";

export const ORPHAN_SWEEP_INTERVAL_MS = 60_000;

export class WorkerWatchdogError extends Error {
  constructor(op: Op, ms: number) {
    super(`worker watchdog: ${op} exceeded ${ms}ms`);
    this.name = "WorkerWatchdogError";
  }
}

/** Stands in for the error a run never reported because Pond crashed under it. */
export class TaskLeaseExpiredError extends Error {
  constructor() {
    super("Pond stopped before this task finished");
    this.name = "TaskLeaseExpiredError";
  }
}

/** Aborts running tasks when another Library opens; settlement puts them back in the queue without spending an attempt. */
export class LibrarySwitchInterrupt extends Error {
  constructor() {
    super("Paused while another library opened");
    this.name = "LibrarySwitchInterrupt";
  }
}

interface WorkerContext {
  signal: AbortSignal;
  reportActivity: ReportDownloadActivity;
  leaseToken: string;
  cancellationFence: number;
  /** This run's 1-based attempt, and the task's limit. */
  attempt: number;
  maxAttempts: number;
}

type Worker = (
  saveId: string,
  payload: JsonValue,
  ctx: WorkerContext,
) => Promise<void>;

const HarvestPayloadSchema = z
  .object({
    force: z.coerce.boolean().optional(),
    linkedPage: z.coerce.boolean().optional(),
  })
  .catch({});

const ArchivePayloadSchema = z
  .object({ scope: z.enum(["page", "site"]).optional().catch(undefined) })
  .catch({});

const FetchVideoPayloadSchema = z
  .object({
    requested: z.boolean().optional().catch(undefined),
    priority: z.string().optional().catch(undefined),
    download: DownloadRequestSchema.optional().catch(undefined),
  })
  .catch({});

export const WORKERS = {
  harvest_metadata: async (saveId, payload, ctx) => {
    const { runHarvestMetadata } = await import("./workers/harvest-metadata");
    await runHarvestMetadata(saveId, HarvestPayloadSchema.parse(payload), ctx);
  },
  capture_tweet: async (saveId, payload, ctx) => {
    const { runCaptureTweetTask } = await import("./workers/capture-tweet");
    await runCaptureTweetTask(saveId, ctx.signal, {
      force: TaskPayloadSchema.parse(payload).force === true,
    });
  },
  render_text_cover: async (saveId, payload) => {
    const { runRenderTextCover } = await import("./workers/render-text-cover");
    await runRenderTextCover(saveId, {
      force: TaskPayloadSchema.parse(payload).force === true,
    });
  },
  fetch_blobs: async (saveId, _payload, ctx) => {
    const { runFetchBlobs } = await import("./workers/fetch-blobs");
    await runFetchBlobs(saveId, ctx);
  },
  archive_page: async (saveId, payload, ctx) => {
    const { runArchivePage } = await import("./workers/archive-page");
    await runArchivePage(saveId, ArchivePayloadSchema.parse(payload), ctx);
  },
  fetch_video_ytdlp: async (saveId, payload, ctx) => {
    const { runFetchVideoYtdlp } = await import("./workers/fetch-video-ytdlp");
    await runFetchVideoYtdlp(
      saveId,
      FetchVideoPayloadSchema.parse(payload),
      ctx,
    );
  },
  ensure_poster: async (saveId, _payload, ctx) => {
    const { runEnsurePoster } = await import("./workers/ensure-poster");
    await runEnsurePoster(saveId, { worker: ctx });
  },
  fetch_avatar: async (saveId) => {
    const { runFetchAvatar } = await import("./workers/fetch-avatar");
    await runFetchAvatar(saveId);
  },
  finalize: async (saveId) => {
    const { runFinalize } = await import("./workers/finalize");
    await runFinalize(saveId);
  },
} satisfies Record<Op, Worker>;

export const NON_FATAL_OPS: ReadonlySet<Op> = new Set<Op>([
  "capture_tweet",
  "render_text_cover",
  "archive_page",
  "fetch_video_ytdlp",
  "ensure_poster",
  "fetch_avatar",
]);

export const metrics = {
  tasksDispatched: 0,
  tasksCompleted: 0,
  tasksFailed: 0,
  tasksBlocked: 0,
  watchdogTrips: 0,
  cascadeEvents: 0,
};

export interface DueTask extends Task {
  source: Source;
  /** A source task claimed to finish from what Pond already holds, so its result says nothing about the site. */
  local?: boolean;
}
