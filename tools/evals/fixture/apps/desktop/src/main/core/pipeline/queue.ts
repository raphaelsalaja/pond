import { MAX_ATTEMPTS, retryDelay } from "./retry.ts";

export interface Task {
  id: string;
  attempts: number;
  dueAt: number;
  state: "waiting" | "running" | "failed";
}

/** Returns the tasks that can start now, oldest first. */
export function claimDueTasks(tasks: Task[], now: number): Task[] {
  return tasks
    .filter((task) => task.state === "waiting" && task.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt);
}

/** Schedules another attempt, or gives up after the last one. */
export function failTask(task: Task, now: number): Task {
  const attempts = task.attempts + 1;
  if (attempts > MAX_ATTEMPTS) return { ...task, attempts, state: "failed" };
  return { ...task, attempts, state: "waiting", dueAt: now + retryDelay(attempts) };
}
