import type {
  EmbeddingMessage,
  EmbeddingRequest,
  EncoderDevice,
} from "./contract";
import type { EmbeddingModel } from "./model";

export interface EmbeddingProcess {
  onMessage: (listener: (message: EmbeddingMessage) => void) => void;
  onExit: (listener: (code: number) => void) => void;
  postMessage: (request: EmbeddingRequest) => void;
  kill: () => void;
}

const CHECK_MS = 10_000;
/** The longest answer, a batch of video without a GPU, takes about twelve seconds, so a process silent for this many checks is stuck. They are counted, not timed, because a computer that slept made none. */
const STUCK_CHECKS = 12;

interface DeviceLog {
  info: (message: string, detail: EncoderDevice) => void;
  warn: (message: string, detail: EncoderDevice) => void;
}

/**
 * Says where each encoder runs, once, and again only when that changes. The model's process closes
 * whenever it is idle, so an encoder opens many times in a session.
 */
export function encoderDeviceLog(
  log: DeviceLog,
): (device: EncoderDevice) => void {
  const last = new Map<EncoderDevice["encoder"], EncoderDevice["device"]>();
  return (device) => {
    if (last.get(device.encoder) === device.device) return;
    last.set(device.encoder, device.device);
    if (device.device === "gpu") {
      log.info("[embedding-gemma] encoder runs on the GPU", device);
    } else {
      log.warn(
        "[embedding-gemma] encoder can't use the GPU, so it runs on the CPU, which is far slower",
        device,
      );
    }
  };
}

/** Opens the model in its own process. If that process ends or gets stuck, the next input starts another one. */
export async function openModelProcess(
  spawn: () => EmbeddingProcess,
  root: string,
  opened: (device: EncoderDevice) => void = () => undefined,
): Promise<EmbeddingModel> {
  const waiting = new Map<number, PromiseWithResolvers<Array<number>>>();
  let child: EmbeddingProcess | null = null;
  let disposed = false;
  let nextId = 1;
  let checks: ReturnType<typeof setInterval> | null = null;

  /** Starts over on any answer, which proves the process is alive however long its queue is. */
  function watch(watched: EmbeddingProcess): void {
    if (checks) clearInterval(checks);
    checks = null;
    if (waiting.size === 0) return;
    let silent = 0;
    checks = setInterval(() => {
      silent += 1;
      if (silent >= STUCK_CHECKS) watched.kill();
    }, CHECK_MS);
    checks.unref();
  }

  function start(): EmbeddingProcess {
    const started = spawn();
    started.onMessage((response) => {
      if ("encoder" in response) {
        opened(response);
        return;
      }
      const request = waiting.get(response.id);
      waiting.delete(response.id);
      watch(started);
      if (response.ok) request?.resolve(response.vector);
      else request?.reject(new Error(response.error));
    });
    started.onExit((code) => {
      if (child === started) child = null;
      for (const request of waiting.values()) {
        request.reject(
          new Error(`[embedding-gemma] the model process ended with ${code}`),
        );
      }
      waiting.clear();
      watch(started);
    });
    return started;
  }

  function ask(input: EmbeddingRequest["input"]): Promise<Array<number>> {
    if (disposed) {
      return Promise.reject(new Error("[embedding-gemma] the model is closed"));
    }
    child ??= start();
    const id = nextId++;
    const request = Promise.withResolvers<Array<number>>();
    waiting.set(id, request);
    if (waiting.size === 1) watch(child);
    child.postMessage({ id, root, input });
    return request.promise;
  }

  function dispose(): Promise<void> {
    disposed = true;
    child?.kill();
    return Promise.resolve();
  }

  try {
    await ask(null);
  } catch (cause) {
    await dispose();
    throw cause;
  }
  return { embed: ask, dispose };
}
