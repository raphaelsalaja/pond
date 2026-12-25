import { hostModel } from "../model-process/connection";
import { electronModelProcess } from "../model-process/spawn";
import { EmbeddingWorkerResponseSchema } from "./contract";
import type { EmbeddingRequest, EmbeddingVector } from "./contract";
import type { EmbeddingEngine, EmbeddingModelFiles } from "./engine";

export async function openEmbeddingProcess(
  files: EmbeddingModelFiles,
): Promise<EmbeddingEngine> {
  const model = await hostModel(
    electronModelProcess<EmbeddingRequest, EmbeddingVector>({
      label: "embedding-gemma",
      entry: "embedding-worker.js",
      serviceName: "Pond Embedding Model",
      response: EmbeddingWorkerResponseSchema,
    }),
    { type: "open", ...files },
  );
  return {
    embed: (text) => model.request({ type: "embed", text }),
    dispose: () => model.dispose(),
  };
}
