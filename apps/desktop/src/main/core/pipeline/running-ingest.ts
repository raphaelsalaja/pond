interface RunningIngest {
  saveId: string;
  controller: AbortController;
}

const runningIngest = new Map<string, RunningIngest>();

export function trackRunningIngest(
  task: { id: string; saveId: string },
  controller: AbortController,
): void {
  runningIngest.set(task.id, { saveId: task.saveId, controller });
}

export function untrackRunningIngest(taskId: string): void {
  runningIngest.delete(taskId);
}

/** Saves whose worker hasn't finished, including one that was told to stop and is still unwinding. */
export function savesWithRunningIngest(): Array<string> {
  return [...new Set([...runningIngest.values()].map((run) => run.saveId))];
}

export function abortRunningIngest(taskId: string): void {
  runningIngest.get(taskId)?.controller.abort();
}

export function abortRunningIngestForSave(saveId: string): void {
  for (const run of runningIngest.values()) {
    if (run.saveId === saveId) run.controller.abort();
  }
}

export function abortAllRunningIngest(reason: Error): void {
  for (const { controller } of runningIngest.values()) {
    controller.abort(reason);
  }
}
