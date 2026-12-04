import { AsyncLocalStorage } from "node:async_hooks";
import { promiseHooks } from "node:v8";

const labels = new AsyncLocalStorage<string>();
let spent = new Map<string, number>();
let current: string | undefined;
let since = 0;

function switchTo(label: string | undefined): void {
  if (label === current) return;
  const now = performance.now();
  if (current !== undefined) {
    spent.set(current, (spent.get(current) ?? 0) + now - since);
  }
  current = label;
  since = now;
}

/**
 * Names the main-process work `run` does, so a freeze can be traced to it. Labels are logged:
 * use fixed names, never text from a Save, a path, or a search.
 */
export function labelWork<T>(label: string, run: () => T): T {
  const outer = current;
  switchTo(label);
  try {
    return labels.run(label, run);
  } finally {
    switchTo(outer);
  }
}

/** Keeps charging labelled work after each `await`. Work that is only pending never runs, so it costs nothing here. */
export function trackAsyncWork(): () => void {
  const stop = promiseHooks.createHook({
    before: () => switchTo(labels.getStore()),
    after: () => switchTo(undefined),
  });
  return () => void stop.call(undefined);
}

/** Milliseconds each label held the thread since the last call. */
export function takeWork(): Map<string, number> {
  const taken = spent;
  spent = new Map();
  return taken;
}
