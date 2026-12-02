import type { RenderedPost } from "@pond/render";
import type {
  PostRenderJob,
  PostRenderRequest,
  PostRenderResponse,
} from "./contract";

/**
 * Wasm linear memory only grows, and V8 frees it only when the instance is
 * collected, so a long run of renders in one process piles it up. Each worker
 * process is thrown away after a bounded number of renders instead.
 */
const DEFAULT_LIMITS = {
  /** A wasm render takes well under a second; one stuck this long never finishes. */
  timeoutMs: 20_000,
  recycleAfter: 40,
  idleMs: 30_000,
  /** Callers render one post at a time (light, then dark), so a long queue means callers are piling up. */
  maxQueued: 8,
  /** Crashes or timeouts in a row before native rendering is off until the next launch. */
  maxConsecutiveFailures: 3,
};

export type PostRenderLimits = typeof DEFAULT_LIMITS;

export interface PostRenderProcess {
  onMessage: (listener: (response: PostRenderResponse) => void) => void;
  onExit: (listener: (code: number) => void) => void;
  postMessage: (request: PostRenderRequest) => void;
  kill: () => void;
}

export interface PostRenderHostDependencies {
  spawn: () => PostRenderProcess;
  warn: (message: string, detail?: string) => void;
  scheduleTimer?: (run: () => void, ms: number) => () => void;
  limits?: Partial<PostRenderLimits>;
}

function scheduleTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

interface PendingRender {
  request: PostRenderRequest;
  resolve: (value: RenderedPost | null) => void;
}

interface Worker {
  child: PostRenderProcess;
  current: PendingRender | null;
  renders: number;
  cancelTimeout: (() => void) | null;
  cancelIdle: (() => void) | null;
  /** Set before an intentional kill, so its exit isn't counted as a crash. */
  retired: boolean;
}

export interface PostRenderHost {
  /** Null means draw the fallback card: no renderer, the post failed, or the renderer is off. */
  render: (job: PostRenderJob) => Promise<RenderedPost | null>;
  /** Kills the worker without waiting, so quitting never waits on a render. */
  dispose: () => void;
}

/** Runs the wasm post renderer in one worker process at a time, off the main process. */
export function createPostRenderHost(
  deps: PostRenderHostDependencies,
): PostRenderHost {
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const schedule = deps.scheduleTimer ?? scheduleTimer;
  const queue: Array<PendingRender> = [];
  let worker: Worker | null = null;
  let nextId = 1;
  let consecutiveFailures = 0;
  let off = false;
  let disposed = false;

  function clearTimers(target: Worker): void {
    target.cancelTimeout?.();
    target.cancelTimeout = null;
    target.cancelIdle?.();
    target.cancelIdle = null;
  }

  function retire(target: Worker): void {
    if (target.retired) return;
    target.retired = true;
    clearTimers(target);
    if (worker === target) worker = null;
    target.child.kill();
  }

  function turnOff(reason: string): void {
    if (off) return;
    off = true;
    deps.warn(
      "native post rendering is off until Pond restarts; cards use the fallback renderer",
      reason,
    );
    for (const pending of queue.splice(0)) pending.resolve(null);
  }

  function recordFailure(reason: string): void {
    consecutiveFailures += 1;
    deps.warn("post render worker failed", reason);
    if (consecutiveFailures >= limits.maxConsecutiveFailures) {
      turnOff(`${consecutiveFailures} worker failures in a row`);
    }
  }

  function finish(target: Worker, value: RenderedPost | null): void {
    const current = target.current;
    target.current = null;
    target.cancelTimeout?.();
    target.cancelTimeout = null;
    current?.resolve(value);
  }

  function settle(target: Worker, response: PostRenderResponse): void {
    const current = target.current;
    if (!current || response.id !== current.request.id) return;
    target.renders += 1;
    switch (response.status) {
      case "rendered": {
        consecutiveFailures = 0;
        finish(target, {
          png: Buffer.from(response.png),
          width: response.width,
          height: response.height,
          warnings: response.warnings,
        });
        if (target.renders >= limits.recycleAfter) retire(target);
        break;
      }
      case "failed": {
        /** A trapped wasm instance can be left half-written, so it never draws another post. */
        deps.warn("post render failed", response.error);
        finish(target, null);
        retire(target);
        break;
      }
      case "unavailable": {
        finish(target, null);
        retire(target);
        turnOff(response.error);
        break;
      }
    }
    pump();
  }

  function spawn(): Worker | null {
    let child: PostRenderProcess;
    try {
      child = deps.spawn();
    } catch (error) {
      turnOff(error instanceof Error ? error.message : String(error));
      return null;
    }
    const created: Worker = {
      child,
      current: null,
      renders: 0,
      cancelTimeout: null,
      cancelIdle: null,
      retired: false,
    };
    child.onMessage((response) => settle(created, response));
    child.onExit((code) => {
      const crashed = !created.retired;
      created.retired = true;
      clearTimers(created);
      if (worker === created) worker = null;
      if (created.current) {
        finish(created, null);
        if (crashed) recordFailure(`exited with code ${code} mid-render`);
      }
      pump();
    });
    return created;
  }

  function pump(): void {
    if (disposed) return;
    if (off) {
      for (const pending of queue.splice(0)) pending.resolve(null);
      return;
    }
    if (worker?.current) return;
    const next = queue.shift();
    if (!next) {
      if (worker && !worker.cancelIdle) {
        const idle = worker;
        idle.cancelIdle = schedule(() => {
          idle.cancelIdle = null;
          if (!idle.current) retire(idle);
        }, limits.idleMs);
      }
      return;
    }
    worker ??= spawn();
    const target = worker;
    if (!target) {
      next.resolve(null);
      pump();
      return;
    }
    target.cancelIdle?.();
    target.cancelIdle = null;
    target.current = next;
    target.cancelTimeout = schedule(() => {
      if (target.current !== next) return;
      finish(target, null);
      retire(target);
      recordFailure(`no answer after ${limits.timeoutMs} ms`);
      pump();
    }, limits.timeoutMs);
    target.child.postMessage(next.request);
  }

  function render(job: PostRenderJob): Promise<RenderedPost | null> {
    if (disposed || off) return Promise.resolve(null);
    if (queue.length >= limits.maxQueued) {
      deps.warn("post render queue is full; using the fallback card");
      return Promise.resolve(null);
    }
    const { promise, resolve } = Promise.withResolvers<RenderedPost | null>();
    const request: PostRenderRequest = { ...job, id: nextId++ };
    queue.push({ request, resolve });
    pump();
    return promise;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const pending of queue.splice(0)) pending.resolve(null);
    const current = worker;
    worker = null;
    if (current) {
      finish(current, null);
      retire(current);
    }
  }

  return { render, dispose };
}
