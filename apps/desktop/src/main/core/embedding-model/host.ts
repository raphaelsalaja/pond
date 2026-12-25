import { hostModel } from "../model-process/connection";
import { electronModelProcess } from "../model-process/spawn";
import { EmbeddingWorkerResponseSchema } from "./contract";
import type { EmbeddingRequest, EmbeddingVector } from "./contract";
import type { EmbeddingEngine } from "./engine";

export async function openEmbeddingProcess(
  modelDir: string,
): Promise<EmbeddingEngine> {
  const model = await hostModel(
    electronModelProcess<EmbeddingRequest, EmbeddingVector>({
      label: "embedding-gemma",
      entry: "embedding-worker.js",
      serviceName: "Pond Embedding Model",
      response: EmbeddingWorkerResponseSchema,
    }),
    { type: "open", modelDir },
  );
  return {
    embed: (text) => model.request({ type: "embed", text }),
    dispose: () => model.dispose(),
  };
}
