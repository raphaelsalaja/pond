import { EmbeddingRequestSchema } from "./contract";
import type { EmbeddingRequest, EmbeddingResponse } from "./contract";
import { openEmbeddingTextModel } from "./model";
import type { EmbeddingTextModel } from "./model";

/**
 * Runs in a utility process. ONNX Runtime opens and runs a model without giving the thread back, and
 * running out of memory ends the process, so neither may happen in main.
 */
let model: Promise<EmbeddingTextModel> | null = null;

async function answer(request: EmbeddingRequest): Promise<EmbeddingResponse> {
  const { id, root, text } = request;
  try {
    model ??= openEmbeddingTextModel(root).catch((cause: unknown) => {
      model = null;
      throw cause;
    });
    const opened = await model;
    const vector = text === null ? [] : await opened.embed(text);
    return { id, ok: true, vector };
  } catch (error) {
    return {
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

process.parentPort.on("message", (event) => {
  const request = EmbeddingRequestSchema.safeParse(event.data);
  if (!request.success) return;
  void answer(request.data).then((response) =>
    process.parentPort.postMessage(response),
  );
});
