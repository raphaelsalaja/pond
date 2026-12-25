import { answerRequest } from "../model-process/answer";
import type { EmbeddingRequest, EmbeddingVector } from "./contract";
import { EmbeddingWorkerRequestSchema } from "./contract";
import { openEmbeddingEngine } from "./engine";
import type { EmbeddingEngine } from "./engine";

let engine: EmbeddingEngine | null = null;

async function answer(request: EmbeddingRequest): Promise<EmbeddingVector> {
  if (request.type === "open") {
    engine = await openEmbeddingEngine(request.modelDir);
    return [];
  }
  if (!engine) throw new Error("the embedding model is not open");
  return engine.embed(request.text);
}

/** Requests run side by side, so a search never waits for a batch of memory files. */
process.parentPort.on("message", (event) => {
  const request = EmbeddingWorkerRequestSchema.parse(event.data);
  void answerRequest(request.id, () => answer(request));
});
