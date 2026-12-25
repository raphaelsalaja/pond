import type { ModelProcessRequest, ModelProcessResponse } from "./contract";

/** The longest answer takes a few seconds, so a process silent for this long is stuck. */
const STUCK_MS = 60_000;

export interface ModelProcess<Body, Result> {
  /** Null stands for an answer that doesn't match the contract. */
  onMessage: (
    listener: (response: ModelProcessResponse<Result> | null) => void,
  ) => void;
  onExit: (listener: (code: number) => void) => void;
  postMessage: (request: ModelProcessRequest<Body>) => void;
  kill: () => void;
}

export interface ModelProcessDependencies<Body, Result> {
  /** Names the model in errors. */
  label: string;
  spawn: () => ModelProcess<Body, Result>;
  schedule: (run: () => void, ms: number) => () => void;
}

interface Pending<Result> {
  resolve: (result: Result) => void;
  reject: (error: Error) => void;
}

interface ModelConnection<Body, Result> {
  readonly closed: boolean;
  request(body: Body): Promise<Result>;
  close(reason: string): void;
}

function connect<Body, Result>({
  label,
  spawn,
  schedule,
}: ModelProcessDependencies<Body, Result>): ModelConnection<Body, Result> {
  const child = spawn();
  const pending = new Map<number, Pending<Result>>();
  let nextId = 1;
  let closed = false;
  let cancelStuck: (() => void) | null = null;

  function close(reason: string): void {
    if (closed) return;
    closed = true;
    cancelStuck?.();
    child.kill();
    for (const { reject } of pending.values()) {
      reject(new Error(`[${label}] ${reason}`));
    }
    pending.clear();
  }

  /** Any answer proves the process is alive, so a long queue is not mistaken for a stuck one. */
  function watch(): void {
    cancelStuck?.();
    cancelStuck = pending.size
      ? schedule(() => close("the model process stopped answering"), STUCK_MS)
      : null;
  }

  child.onMessage((response) => {
    if (!response) {
      close("the model process sent a malformed answer");
      return;
    }
    const waiting = pending.get(response.id);
    if (!waiting) return;
    pending.delete(response.id);
    watch();
    if (response.ok) waiting.resolve(response.result);
    else waiting.reject(new Error(`[${label}] ${response.error}`));
  });
  child.onExit((code) => close(`the model process exited with code ${code}`));

  return {
    get closed() {
      return closed;
    },
    request(body) {
      if (closed) {
        return Promise.reject(new Error(`[${label}] the model process ended`));
      }
      const id = nextId++;
      const { promise, resolve, reject } = Promise.withResolvers<Result>();
      pending.set(id, { resolve, reject });
      if (pending.size === 1) watch();
      child.postMessage({ ...body, id });
      return promise;
    },
    close,
  };
}

/** Starts a process whose first request opens the model, and ends it when that fails. */
async function openModelProcess<Body, Result>(
  deps: ModelProcessDependencies<Body, Result>,
  opening: Body,
): Promise<ModelConnection<Body, Result>> {
  const connection = connect(deps);
  try {
    await connection.request(opening);
    return connection;
  } catch (cause) {
    connection.close("the model did not open");
    throw cause;
  }
}

export interface HostedModel<Body, Result> {
  request(body: Body): Promise<Result>;
  dispose(): Promise<void>;
}

/**
 * Runs a model in its own process. Neither V8 nor the native runtime gives a model's memory back
 * to the system while its process lives, so disposing ends the process.
 */
export async function hostModel<Body, Result>(
  deps: ModelProcessDependencies<Body, Result>,
  opening: Body,
): Promise<HostedModel<Body, Result>> {
  const open = () => openModelProcess(deps, opening);
  let current = Promise.resolve(await open());
  let disposed = false;

  /** Replaces a process that ended on its own. A failed replacement is tried again by the next call. */
  async function connection(): Promise<ModelConnection<Body, Result>> {
    const active = current;
    const live = await active.catch(() => null);
    if (disposed) throw new Error(`[${deps.label}] the model was released`);
    if (live && !live.closed) return live;
    if (current === active) current = open();
    return current;
  }

  return {
    request: async (body) => (await connection()).request(body),
    async dispose() {
      disposed = true;
      const live = await current.catch(() => null);
      live?.close("the model was released");
    },
  };
}
