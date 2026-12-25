import type { EmbeddingRequest, EmbeddingResponse } from "./contract";
import type { EmbeddingTextModel } from "./model";

export interface EmbeddingProcess {
  onMessage: (listener: (response: EmbeddingResponse) => void) => void;
  onExit: (listener: (code: number) => void) => void;
  postMessage: (request: EmbeddingRequest) => void;
  kill: () => void;
}

/** Opens the model in its own process. If that process ends, the next text starts another one. */
export async function openModelProcess(
  spawn: () => EmbeddingProcess,
  root: string,
): Promise<EmbeddingTextModel> {
  const waiting = new Map<number, PromiseWithResolvers<Array<number>>>();
  let child: EmbeddingProcess | null = null;
  let disposed = false;
  let nextId = 1;

  function start(): EmbeddingProcess {
    const started = spawn();
    started.onMessage((response) => {
      const request = waiting.get(response.id);
      waiting.delete(response.id);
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
    });
    return started;
  }

  function ask(text: string | null): Promise<Array<number>> {
    if (disposed) {
      return Promise.reject(new Error("[embedding-gemma] the model is closed"));
    }
    child ??= start();
    const id = nextId++;
    const request = Promise.withResolvers<Array<number>>();
    waiting.set(id, request);
    child.postMessage({ id, root, text });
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
