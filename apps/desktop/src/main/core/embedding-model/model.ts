import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  EMBEDDING_TOKEN_MAX_LENGTH,
  normalizedEmbeddingVector,
} from "../../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../../shared/on-device-models";
import { replaceFile } from "../../lib/atomic-file";
import { compileTokenizer, openTokenizer } from "../embedding-tokenizer";
import type { EmbeddingTokenizer } from "../embedding-tokenizer";
import type { PinnedModelFile } from "../model-download";

const EMBEDDING_MODEL_DTYPE = "q4";

export type EmbeddingEncoder = "vision" | "audio";

export interface EmbeddingTextModel {
  /** The unit vector of a text that already carries its task prompt. */
  embed(text: string): Promise<Array<number>>;
  dispose(): Promise<void>;
}

/** Every file the text model reads, pinned so an interrupted or corrupt cache is detected and repaired instead of failing every load. */
export const EMBEDDING_MODEL_FILES: ReadonlyArray<PinnedModelFile> = [
  {
    file: "config.json",
    size: 5031,
    sha256: "8d011bfe08b5e345bbe0b81e5c6fd02c381920b345b986047bc2a33ce7b90d1d",
  },
  {
    file: "tokenizer.json",
    size: 32_170_510,
    sha256: "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
  },
  {
    file: `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx`,
    size: 490_742,
    sha256: "f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9",
  },
  {
    file: `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx_data`,
    size: 174_028_800,
    sha256: "c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49",
  },
];

/** What each encoder reads on top of the text model, which every vector needs. */
export const EMBEDDING_ENCODER_FILES = {
  vision: [
    {
      file: `onnx/vision_encoder_${EMBEDDING_MODEL_DTYPE}.onnx`,
      size: 159_400,
      sha256:
        "7ea284226d4938f0ad921ab091f1d80a9ca699aa802984ef5cd5eec4f4761d96",
    },
    {
      file: `onnx/vision_encoder_${EMBEDDING_MODEL_DTYPE}.onnx_data`,
      size: 108_957_696,
      sha256:
        "0a9d6c927334f152a33dd90874f65d6ea5228999abe6a450d3f7813677fa704c",
    },
  ],
  audio: [
    {
      file: "processor_config.json",
      size: 1788,
      sha256:
        "168f6a08522f3ce5dea596d94d003af2fd691742d4f41fe1f9d8cce76bfbf69c",
    },
    {
      file: `onnx/audio_encoder_${EMBEDDING_MODEL_DTYPE}.onnx`,
      size: 245_543,
      sha256:
        "c4cce3370e72262280d00293cac038896050a03a8e9a27e10b061ca97510296e",
    },
    {
      file: `onnx/audio_encoder_${EMBEDDING_MODEL_DTYPE}.onnx_data`,
      size: 189_075_968,
      sha256:
        "ba9328e6341360974083085b44b2bba265003bda564740f7c4c23ed9928f17e2",
    },
  ],
} as const satisfies Record<EmbeddingEncoder, ReadonlyArray<PinnedModelFile>>;

/** Made from the pinned tokenizer.json. A new layout in `embedding-tokenizer.ts` needs a new name here. */
export const COMPILED_TOKENIZER_FILE = "tokenizer.sqlite";

const SentenceEmbeddingSchema = z.object({
  sentence_embedding: z.object({ data: z.instanceof(Float32Array) }),
});

export async function openEmbeddingTextModel(
  root: string,
): Promise<EmbeddingTextModel> {
  const tokenizerPath = join(root, COMPILED_TOKENIZER_FILE);
  /** Only the first load gets here without the file, and it holds the cache lock. */
  if (!existsSync(tokenizerPath)) {
    const json = await readFile(join(root, "tokenizer.json"));
    await replaceFile(tokenizerPath, compileTokenizer(json), "tokenizer");
  }
  const tokenizer = openTokenizer(tokenizerPath);
  try {
    return await openModelWith(tokenizer, root);
  } catch (cause) {
    /** The caller deletes the tokenizer's file next, which Windows refuses while it is open. */
    tokenizer.close();
    throw cause;
  }
}

async function openModelWith(
  tokenizer: EmbeddingTokenizer,
  root: string,
): Promise<EmbeddingTextModel> {
  const { AutoConfig, AutoModel, Tensor, env } =
    await import("@huggingface/transformers");
  env.allowLocalModels = false;
  env.useCustomCache = true;
  /** The library's own cache starts reading a file as soon as it finds it, which holds all of the weights in memory although ONNX Runtime only needs their path. */
  env.customCache = {
    async match(request: string): Promise<Response | string | undefined> {
      const known = EMBEDDING_MODEL_FILES.find(({ file }) =>
        request.endsWith(`/${file}`),
      );
      if (!known) return undefined;
      const path = join(root, known.file);
      return known.file.endsWith(".json")
        ? new Response(await readFile(path))
        : path;
    },
    put: () => Promise.resolve(),
  };
  const options = { revision: EMBEDDING_MODEL.revision };
  const config = await AutoConfig.from_pretrained(EMBEDDING_MODEL.id, options);
  Object.assign(config, { audio_config: null, vision_config: null });
  const model = await AutoModel.from_pretrained(EMBEDDING_MODEL.id, {
    ...options,
    config,
    device: "cpu",
    dtype: EMBEDDING_MODEL_DTYPE,
    /** ONNX Runtime's own memory pool doubles whenever it grows. Two long inputs take it past the largest block Chromium lets a process have, which ends the process. */
    session_options: { enableCpuMemArena: false },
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
    dispose: async () => {
      tokenizer.close();
      await model.dispose();
    },
  };
}
