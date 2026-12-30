import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { CaptureDraftSchema, CaptureItemSchema } from "@pond/schema/capture";
import type {
  CaptureDraft,
  CaptureMetadata,
  CaptureReceipt,
} from "@pond/schema/capture";
import log from "electron-log/main.js";
import { z } from "zod";
import { renameWithRetry } from "../lib/rename-retry";

const JobSchema = z.object({
  draft: CaptureDraftSchema.extend({
    items: z.array(CaptureItemSchema).max(500),
  }),
  total: z.number().int().nonnegative().optional(),
  library: z.string(),
  completed: z.number().int().nonnegative(),
  saveIds: z.array(z.string()),
  duplicateCount: z.number().int().nonnegative().default(0),
  error: z.string().optional(),
  warning: z.string().optional(),
  state: z.enum(["accepted", "processing", "complete", "failed", "cancelled"]),
});
type Job = z.infer<typeof JobSchema>;

export interface ProcessedCapture {
  id: string;
  duplicate?: boolean;
  warning?: string;
}

export const CAPTURE_METADATA_WARNING =
  "Saved without your tags, notes or folders. Add them in Pond.";

/** The save already exists by now, so a metadata failure downgrades to a warning instead of failing the capture. */
export async function applyAfterSave(
  saved: ProcessedCapture,
  apply: () => Promise<void>,
): Promise<ProcessedCapture> {
  try {
    await apply();
    return saved;
  } catch (error) {
    log.warn("[pond capture] metadata failed after save", saved.id, error);
    return { ...saved, warning: CAPTURE_METADATA_WARNING };
  }
}

export interface CaptureQueuePorts {
  root(): string;
  /** Whether the Library the running code is in is still open. Inside a Library `root` never changes, so only this tells a job that its Library closed. */
  stillOpen?: () => boolean;
  readStored?: (path: string) => Promise<string>;
  writeStored?: (path: string, value: string) => Promise<void>;
  process(
    item: CaptureDraft["items"][number],
    metadata: CaptureMetadata,
    identity: string,
    originUrl?: string,
    trigger?: string,
  ): Promise<ProcessedCapture>;
  onComplete?: (receipt: CaptureReceipt) => void | Promise<void>;
  transfer<T>(operation: () => Promise<T>): Promise<T>;
}

/**
 * How long a finished job's file stays after its last change. Receipts answer
 * status polls and repeated accepts of the same draft until then; recovery
 * deletes them afterwards, with any payload a failed job still holds.
 */
export const FINISHED_CAPTURE_RETENTION_MS = 24 * 60 * 60 * 1000;

const directory = (root: string) => join(root, ".capture-queue");
const path = (root: string, id: string) => join(directory(root), `${id}.json`);
const isMissing = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

async function jobIds(root: string): Promise<Array<string>> {
  const entries = await readdir(directory(root)).catch((): Array<string> => []);
  return entries
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -5));
}

/**
 * Whether `root` is where the job's Library lives now. The queue travels inside
 * the Library, so a rename or move leaves its jobs naming the old path. So does
 * a copy, whose original still holds the job. When the old parent folder is
 * missing too, the path may be on an unplugged drive or another computer.
 */
async function movedTo(root: string, job: Job): Promise<boolean> {
  if (!isAbsolute(job.library) || !existsSync(dirname(job.library))) {
    return false;
  }
  try {
    const named = await stat(path(job.library, job.draft.id));
    const stored = await stat(path(root, job.draft.id));
    /** A case-only rename leaves both paths naming one file. */
    return named.dev === stored.dev && named.ino === stored.ino;
  } catch (error) {
    if (isMissing(error)) return true;
    throw error;
  }
}

const receipt = (job: Job): CaptureReceipt => {
  const out: CaptureReceipt = {
    id: job.draft.id,
    library: job.library,
    state: job.state,
    completed: job.completed,
    total: job.total ?? job.draft.items.length,
    error: job.error,
    saveIds: job.saveIds,
    duplicateCount: job.duplicateCount,
  };
  if (job.warning) {
    out.warning = job.warning;
  }
  return out;
};

export function createCaptureQueue(ports: CaptureQueuePorts) {
  const active = new Map<string, Promise<void>>();
  let serial = Promise.resolve();
  let admission = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = admission.then(operation);
    admission = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async function persist(job: Job) {
    await mkdir(directory(job.library), { recursive: true });
    const target = path(job.library, job.draft.id);
    const tmp = `${target}.tmp`;
    const value = JSON.stringify(job);
    if (Buffer.byteLength(value) > 128 * 1024 * 1024) {
      throw new Error("This capture exceeds the capture queue limit.");
    }
    if (ports.writeStored) {
      await ports.writeStored(tmp, value);
    } else {
      await writeFile(tmp, value);
    }
    await renameWithRetry(tmp, target);
  }
  async function readAny(root: string, id: string): Promise<Job> {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
      throw new Error("Invalid capture ID.");
    }
    const target = path(root, id);
    const value = ports.readStored
      ? await ports.readStored(target)
      : await readFile(target, "utf8");
    const result = JobSchema.parse(JSON.parse(value));
    if (result.draft.id !== id) {
      throw new Error("This capture file doesn't match its ID.");
    }
    return result;
  }
  async function read(root: string, id: string): Promise<Job> {
    const job = await readAny(root, id);
    if (job.library !== root) {
      throw new Error("This capture belongs to another library.");
    }
    return job;
  }
  /** Reads a job for recovery, or null when it belongs to another Library. */
  function claim(root: string, id: string): Promise<Job | null> {
    return serialize(() =>
      ports.transfer(async () => {
        const job = await readAny(root, id);
        if (job.library === root) return job;
        if (!(await movedTo(root, job))) return null;
        job.library = root;
        await persist(job);
        return job;
      }),
    );
  }
  /** Whether the job's Library is no longer the one to work on: another is open, or its own has closed. */
  function elsewhere(job: Job): boolean {
    return ports.root() !== job.library || ports.stillOpen?.() === false;
  }
  function run(job: Job) {
    const key = path(job.library, job.draft.id);
    if (active.has(key)) return;
    const work = serial
      .then(() =>
        ports.transfer(async () => {
          if (elsewhere(job)) return;
          if (existsSync(`${key}.cancel`)) {
            job.state = "cancelled";
            await persist(job);
            return;
          }
          job.state = "processing";
          job.error = undefined;
          await persist(job);
          try {
            while (job.completed < job.draft.items.length) {
              if (existsSync(`${key}.cancel`)) {
                job.state = "cancelled";
                break;
              }
              if (elsewhere(job)) {
                throw new Error(
                  "Open the original library to resume this capture.",
                );
              }
              const item = job.draft.items[job.completed];
              if (!item) break;
              const result = await ports.process(
                item,
                job.draft.metadata,
                `${job.draft.id}:${job.completed}`,
                job.draft.originUrl,
                job.draft.trigger,
              );
              job.saveIds.push(result.id);
              if (result.duplicate) job.duplicateCount++;
              if (result.warning) job.warning = result.warning;
              job.completed++;
              await persist(job);
            }
            if (job.completed === job.draft.items.length) {
              job.state = "complete";
              job.total = job.draft.items.length;
              job.draft.items = [];
            }
          } catch (error) {
            job.state = "failed";
            job.error = error instanceof Error ? error.message : String(error);
          }
          await persist(job);
          if (job.state === "complete" && ports.onComplete) {
            try {
              await ports.onComplete(receipt(job));
            } catch (error) {
              log.warn(
                "[pond capture] onComplete failed",
                job.draft.id,
                job.saveIds,
                error,
              );
            }
          }
        }),
      )
      .catch(async (cause: unknown) => {
        job.state = "failed";
        job.error = cause instanceof Error ? cause.message : String(cause);
        await persist(job);
      })
      .finally(() => active.delete(key));
    active.set(key, work);
    serial = work.catch(() => {});
  }
  /**
   * Accepts a job and queues it in one turn, so a cancel lands before it, and it never runs,
   * or after it, and it stops.
   */
  function acceptAndRun(
    root: string,
    id: string,
    accept: () => Promise<CaptureReceipt>,
  ): Promise<CaptureReceipt> {
    return serialize(async () => {
      const result = await ports.transfer(accept);
      if (result.state === "accepted") run(await read(root, id));
      return result;
    });
  }
  return {
    async accept(input: CaptureDraft): Promise<CaptureReceipt> {
      const draft = CaptureDraftSchema.parse(input);
      const root = ports.root();
      return acceptAndRun(root, draft.id, async () => {
        try {
          return receipt(await read(root, draft.id));
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        const job: Job = {
          draft,
          library: root,
          state: "accepted",
          completed: 0,
          saveIds: [],
          duplicateCount: 0,
        };
        await persist(job);
        return receipt(job);
      });
    },
    async status(id: string): Promise<CaptureReceipt> {
      return receipt(await read(ports.root(), id));
    },
    async list(): Promise<Array<CaptureReceipt>> {
      const root = ports.root();
      const out: Array<CaptureReceipt> = [];
      for (const id of await jobIds(root)) {
        const job = await readAny(root, id);
        if (job.library === root) out.push(receipt(job));
      }
      return out;
    },
    async resume(
      id: string,
      metadata?: CaptureMetadata,
    ): Promise<CaptureReceipt> {
      const root = ports.root();
      return acceptAndRun(root, id, async () => {
        const job = await read(root, id);
        if (active.has(path(root, id)) || job.state === "complete") {
          return receipt(job);
        }
        await rm(`${path(root, id)}.cancel`, { force: true });
        if (metadata) job.draft.metadata = metadata;
        job.state = "accepted";
        await persist(job);
        return receipt(job);
      });
    },
    async cancel(id: string): Promise<void> {
      const root = ports.root();
      await serialize(() =>
        ports.transfer(async () => {
          const job = await read(root, id);
          if (job.state === "complete") return;
          if (active.has(path(root, id))) {
            await writeFile(`${path(root, id)}.cancel`, "cancel");
            return;
          }
          job.state = "cancelled";
          await persist(job);
        }),
      );
    },
    async recover(now = Date.now()): Promise<void> {
      await this.pruneFinished(now);
      const root = ports.root();
      for (const id of await jobIds(root)) {
        try {
          const job = await claim(root, id);
          if (job?.state !== "accepted" && job?.state !== "processing") {
            continue;
          }
          if (existsSync(`${path(root, id)}.cancel`)) {
            await this.cancel(id);
          } else {
            await this.resume(id);
          }
        } catch (error) {
          log.warn("[pond capture] could not recover job", id, error);
        }
      }
    },
    async pruneFinished(now = Date.now()): Promise<void> {
      const root = ports.root();
      for (const id of await jobIds(root)) {
        const target = path(root, id);
        if (active.has(target)) continue;
        try {
          const { mtimeMs } = await stat(target);
          if (now - mtimeMs < FINISHED_CAPTURE_RETENTION_MS) continue;
          const job = await readAny(root, id);
          if (job.state === "accepted" || job.state === "processing") continue;
          await rm(`${target}.cancel`, { force: true });
          await rm(target, { force: true });
        } catch (error) {
          log.warn("[pond capture] could not prune job", id, error);
        }
      }
    },
    async idle(): Promise<void> {
      await serial;
    },
  };
}
