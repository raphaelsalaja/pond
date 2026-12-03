import { AsyncLocalStorage } from "node:async_hooks";
import { tasks } from "@pond/schema/db";
import type { Task } from "@pond/schema/db";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../db";

type LeasedTask = Pick<
  Task,
  "id" | "saveId" | "leaseToken" | "cancellationFence"
>;

interface WorkerRun {
  task: LeasedTask;
  active: boolean;
}

const workerRun = new AsyncLocalStorage<WorkerRun | null>();

export class StaleWorkerError extends Error {
  constructor(saveId: string) {
    super(`A newer ingest replaced this worker for ${saveId}`);
    this.name = "StaleWorkerError";
  }
}

/** Ties every write the worker makes to its Save to the task's lease. */
export async function runAsSaveWorker<T>(
  task: LeasedTask,
  work: () => Promise<T>,
): Promise<T> {
  const run: WorkerRun = { task, active: true };
  try {
    return await workerRun.run(run, work);
  } finally {
    /** Work the worker left behind, such as a queue kick, inherits this context and must not be judged by a settled lease. */
    run.active = false;
  }
}

/**
 * Runs a write to a Save, unless it comes from a worker that lost its lease on that Save.
 * @remarks Call it inside the mutation scope. Resets take the same scope, so a write that
 * starts here finishes before a reset, and writes nested in it aren't checked again.
 */
export async function writeAsSaveWorker<T>(
  saveId: string,
  write: () => Promise<T>,
): Promise<T> {
  const run = workerRun.getStore();
  if (!run?.active || run.task.saveId !== saveId) return write();
  if (!(await holdsLease(run.task))) throw new StaleWorkerError(saveId);
  return workerRun.run(null, write);
}

async function holdsLease(task: LeasedTask): Promise<boolean> {
  if (!task.leaseToken) return false;
  const db = await getDb();
  const row = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, task.id),
        eq(tasks.status, "running"),
        eq(tasks.leaseToken, task.leaseToken),
        eq(tasks.cancellationFence, task.cancellationFence),
      ),
    )
    .get();
  return row !== undefined;
}
