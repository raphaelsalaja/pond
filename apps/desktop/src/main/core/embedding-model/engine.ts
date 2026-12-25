import { z } from "zod";
import {
  EMBEDDING_TOKEN_MAX_LENGTH,
  normalizedEmbeddingVector,
} from "../../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../../shared/on-device-models";
import { loadTokenizer } from "./compact-tokenizer";
import { EMBEDDING_MODEL_DTYPE } from "./files";

export interface EmbeddingModelFiles {
  /** The folder transformers.js reads its downloads from. */
  cacheDir: string;
  /** The folder in it that holds the pinned model revision. */
  modelDir: string;
}

export interface EmbeddingEngine {
  /** The unit vector of a text that already carries its task prompt. */
  embed(text: string): Promise<Array<number>>;
  dispose(): Promise<void>;
}

const SentenceEmbeddingSchema = z.object({
  sentence_embedding: z.object({ data: z.instanceof(Float32Array) }),
});

/** Opens the text half of the embedding model on the CPU, where its weights stay mapped from disk. */
export async function openEmbeddingEngine({
  cacheDir,
  modelDir,
}: EmbeddingModelFiles): Promise<EmbeddingEngine> {
  const tokenizer = await loadTokenizer(modelDir);
  const { AutoConfig, AutoModel, Tensor, env } =
    await import("@huggingface/transformers");
  env.allowLocalModels = false;
  env.cacheDir = cacheDir;
  const options = { revision: EMBEDDING_MODEL.revision };
  const config = await AutoConfig.from_pretrained(EMBEDDING_MODEL.id, options);
  Object.assign(config, { audio_config: null, vision_config: null });
  const model = await AutoModel.from_pretrained(EMBEDDING_MODEL.id, {
    ...options,
    config,
    device: "cpu",
    dtype: EMBEDDING_MODEL_DTYPE,
  });

  return {
    async embed(text) {
      /** Cutting the end token off with the rest matches how every stored vector was made. */
      const ids = tokenizer.encode(text).slice(0, EMBEDDING_TOKEN_MAX_LENGTH);
      const dims = [1, ids.length];
      const output = SentenceEmbeddingSchema.parse(
        await model({
          input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims),
          attention_mask: new Tensor(
            "int64",
            new BigInt64Array(ids.length).fill(1n),
            dims,
          ),
        }),
      );
      return normalizedEmbeddingVector(output.sentence_embedding.data);
    },
    async dispose() {
      await model.dispose();
    },
  };
}
