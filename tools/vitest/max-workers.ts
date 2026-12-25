import { availableParallelism, loadavg } from "node:os";

const MIN_WORKERS = 2;

/**
 * Vitest gives every run one worker per core, and its browser pool as many again, so a few runs at
 * once overload the machine until tests time out. Local runs take at most half the cores, and fewer
 * when the machine is already busy. CI has the machine to itself and keeps Vitest's default.
 */
export function localMaxWorkers({
  ci = Boolean(process.env.CI),
  cores = availableParallelism(),
  load = loadavg()[0] ?? 0,
} = {}): number | undefined {
  if (ci) return undefined;
  const half = Math.max(MIN_WORKERS, Math.floor(cores / 2));
  return Math.min(half, Math.max(MIN_WORKERS, Math.floor(cores - load)));
}
