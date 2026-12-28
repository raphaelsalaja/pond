import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Tensor } from "@huggingface/transformers";
import { z } from "zod";
import {
  PATCH_VALUES,
  VISION_ENCODER_FRAMES,
} from "../../../shared/embedding-contracts";
import type {
  EmbeddingFrame,
  EmbeddingMedia,
} from "../../../shared/embedding-contracts";
import {
  EMBEDDING_TOKEN_MAX_LENGTH,
  normalizedEmbeddingVector,
} from "../../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../../shared/on-device-models";
import { createSerialQueue, replaceFile } from "../../lib/atomic-file";
import { compileTokenizer, openTokenizer } from "../embedding-tokenizer";
import type { EmbeddingTokenizer } from "../embedding-tokenizer";
import type { PinnedModelFile } from "../model-download";
import type { EmbeddingInput, EncoderDevice } from "./contract";
import audioGraphPath from "./graphs/audio_encoder.onnx.gz?asset";
import visionGraphPath from "./graphs/vision_encoder.onnx.gz?asset";

const EMBEDDING_MODEL_DTYPE = "q4";
const HALF_PRECISION_DTYPE = "q4f16";

export type EmbeddingEncoder = "vision" | "audio";

export interface EmbeddingModel {
  /** The unit vector of a text, picture, video or sound. */
  embed(input: EmbeddingInput): Promise<Array<number>>;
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

export const ALL_EMBEDDING_FILES: ReadonlyArray<PinnedModelFile> = [
  ...EMBEDDING_MODEL_FILES,
  ...EMBEDDING_ENCODER_FILES.vision,
  ...EMBEDDING_ENCODER_FILES.audio,
];

/**
 * The encoders above, calculating in half precision, which takes the GPU less time and memory. They
 * read the same weights, so nobody downloads anything for them. `scripts/half-precision-encoders.py`
 * makes them, and has to run again when the encoders change.
 */
const HALF_PRECISION_GRAPHS = [
  {
    file: `onnx/vision_encoder_${HALF_PRECISION_DTYPE}.onnx`,
    path: visionGraphPath,
  },
  {
    file: `onnx/audio_encoder_${HALF_PRECISION_DTYPE}.onnx`,
    path: audioGraphPath,
  },
];

/** Made from the pinned tokenizer.json. A new layout in `embedding-tokenizer.ts` needs a new name here. */
export const COMPILED_TOKENIZER_FILE = "tokenizer.sqlite";

const OutputSchema = z.record(
  z.string(),
  z.object({ data: z.instanceof(Float32Array) }),
);

const ProcessorConfigSchema = z.object({
  feature_extractor: z.record(z.string(), z.json()),
});

/** The tokens the model was trained to see around and in place of each kind of media. */
const MEDIA_TOKENS = {
  image: { start: "<|image>", item: "<|image|>", end: "<image|>" },
  video: { start: "<|image>", item: "<|video|>", end: "<image|>" },
  audio: { start: "<|audio>", item: "<|audio|>", end: "<audio|>" },
} as const;

const FEATURE_WIDTH = 512;

export function mediaEncoder({ kind }: EmbeddingMedia): EmbeddingEncoder {
  return kind === "audio" ? "audio" : "vision";
}

/** The prompt that holds one placeholder for each piece an encoder made. Every frame is a block of its own. */
export function mediaPrompt(
  kind: EmbeddingMedia["kind"],
  pieces: number,
  blocks: number,
): string {
  const perBlock = pieces / blocks;
  if (!Number.isInteger(perBlock) || perBlock === 0) {
    throw new Error(
      `[embedding-gemma] ${pieces} pieces do not fill ${blocks} ${kind} blocks`,
    );
  }
  const { start, item, end } = MEDIA_TOKENS[kind];
  return `${start}${item.repeat(perBlock)}${end}`.repeat(blocks);
}

/** The encoder reads colours from 0 to 1. Multiplying is what the model's own preprocessing does, to the last bit. */
export function scaledColours(
  frames: ReadonlyArray<EmbeddingFrame>,
): Float32Array {
  const scaled = new Float32Array(
    frames.reduce((length, { pixels }) => length + pixels.length, 0),
  );
  let at = 0;
  for (const { pixels } of frames) {
    for (const value of pixels) scaled[at++] = value * (1 / 255);
  }
  return scaled;
}

export async function openEmbeddingTextModel(
  root: string,
  opened: (device: EncoderDevice) => void = () => undefined,
): Promise<EmbeddingModel> {
  const tokenizerPath = join(root, COMPILED_TOKENIZER_FILE);
  /** Only the first load gets here without the file, and it holds the cache lock. */
  if (!existsSync(tokenizerPath)) {
    const json = await readFile(join(root, "tokenizer.json"));
    await replaceFile(tokenizerPath, compileTokenizer(json), "tokenizer");
  }
  const tokenizer = openTokenizer(tokenizerPath);
  try {
    return await openModelWith(tokenizer, root, opened);
  } catch (cause) {
    /** The caller deletes the tokenizer's file next, which Windows refuses while it is open. */
    tokenizer.close();
    throw cause;
  }
}

async function openModelWith(
  tokenizer: EmbeddingTokenizer,
  root: string,
  opened: (device: EncoderDevice) => void,
): Promise<EmbeddingModel> {
  const {
    AutoConfig,
    Gemma4AudioFeatureExtractor,
    PreTrainedModel,
    Tensor,
    env,
  } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  env.useCustomCache = true;
  /** The library's own cache starts reading a file as soon as it finds it, which holds all of the weights in memory although ONNX Runtime only needs their path. */
  env.customCache = {
    async match(request: string): Promise<Response | string | undefined> {
      const graph = HALF_PRECISION_GRAPHS.find(({ file }) =>
        request.endsWith(`/${file}`),
      );
      if (graph) return new Response(gunzipSync(await readFile(graph.path)));
      const known = ALL_EMBEDDING_FILES.find(({ file }) =>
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
  /** A custom model is one ONNX file run as it is, so the encoders aren't opened with the text model. */
  config.model_type = "custom";

  async function openPart(
    file: string,
    device: "cpu" | "webgpu",
    dtype: typeof EMBEDDING_MODEL_DTYPE | typeof HALF_PRECISION_DTYPE,
  ) {
    const part = await PreTrainedModel.from_pretrained(EMBEDDING_MODEL.id, {
      ...options,
      config,
      device,
      dtype,
      model_file_name: file,
      /** Off for a half precision graph: the library would look for weights of its own. */
      use_external_data_format: dtype === EMBEDDING_MODEL_DTYPE,
      /** ONNX Runtime's own memory pool doubles whenever it grows. Two long inputs take it past the largest block Chromium lets a process have, which ends the process. */
      session_options: {
        enableCpuMemArena: false,
        extra: {
          session: {
            /** Where a graph opened from memory finds its weights. */
            model_external_initializers_file_folder_path: join(root, "onnx"),
          },
        },
      },
    });
    return {
      async run(
        inputs: Record<string, Tensor>,
        output: string,
      ): Promise<Float32Array> {
        const result = OutputSchema.parse(await part(inputs))[output];
        if (!result) throw new Error(`[embedding-gemma] ${file} gave nothing`);
        return result.data;
      },
      dispose: () => part.dispose(),
    };
  }
  type Part = Awaited<ReturnType<typeof openPart>>;

  const text = await openPart("model", "cpu", EMBEDDING_MODEL_DTYPE);

  const inTurn = createSerialQueue();
  let encoder: { name: EmbeddingEncoder; part: Part } | null = null;

  /** An encoder takes seconds for each picture on the CPU, so that is only for a Mac whose GPU can't run it. */
  function openEncoder(name: EmbeddingEncoder): Promise<Part> {
    const file = `${name}_encoder`;
    return openPart(file, "webgpu", HALF_PRECISION_DTYPE).then(
      (part) => {
        opened({ encoder: name, device: "gpu" });
        return part;
      },
      (cause: unknown) => {
        opened({ encoder: name, device: "cpu", cause: String(cause) });
        return openPart(file, "cpu", EMBEDDING_MODEL_DTYPE);
      },
    );
  }

  async function closeEncoder(): Promise<void> {
    const closing = encoder;
    encoder = null;
    await closing?.part.dispose();
  }

  /** Only one encoder is open, because each holds hundreds of megabytes on the GPU. Opening one again takes less time than embedding a picture. */
  function withEncoder<T>(
    name: EmbeddingEncoder,
    work: (part: Part) => Promise<T>,
  ): Promise<T> {
    return inTurn("encoder", async () => {
      if (encoder?.name !== name) await closeEncoder();
      encoder ??= { name, part: await openEncoder(name) };
      return work(encoder.part);
    });
  }

  async function encodeFrames(
    vision: Part,
    frames: ReadonlyArray<EmbeddingFrame>,
  ): Promise<Float32Array> {
    const patches = (frames[0]?.positions.length ?? 0) / 2;
    const parts: Array<Float32Array> = [];
    for (let at = 0; at < frames.length; at += VISION_ENCODER_FRAMES) {
      const run = frames.slice(at, at + VISION_ENCODER_FRAMES);
      const positions = run.flatMap((frame) => [...frame.positions]);
      const features = await vision.run(
        {
          pixel_values: new Tensor("float32", scaledColours(run), [
            run.length,
            patches,
            PATCH_VALUES,
          ]),
          pixel_position_ids: new Tensor(
            "int64",
            BigInt64Array.from(positions),
            [run.length, patches, 2],
          ),
        },
        "image_features",
      );
      parts.push(features);
    }
    const all = new Float32Array(
      parts.reduce((length, part) => length + part.length, 0),
    );
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  }

  async function encodeSound(
    audio: Part,
    samples: Float32Array,
  ): Promise<Float32Array> {
    const { feature_extractor } = ProcessorConfigSchema.parse(
      JSON.parse(await readFile(join(root, "processor_config.json"), "utf8")),
    );
    const extract = new Gemma4AudioFeatureExtractor(feature_extractor);
    const inputs = await extract._call(samples);
    return audio.run(inputs, "audio_features");
  }

  async function vectorOf(
    ids: ReadonlyArray<number>,
    kind: EmbeddingInput["kind"],
    features: Float32Array,
  ): Promise<Array<number>> {
    const dims = [1, ids.length];
    /** The model always takes all three kinds, with no rows for the ones an input lacks. */
    const rows = (of: EmbeddingMedia["kind"]) => {
      const data = of === kind ? features : new Float32Array(0);
      return new Tensor("float32", data, [
        data.length / FEATURE_WIDTH,
        FEATURE_WIDTH,
      ]);
    };
    const vector = await text.run(
      {
        input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims),
        attention_mask: new Tensor(
          "int64",
          new BigInt64Array(ids.length).fill(1n),
          dims,
        ),
        image_features: rows("image"),
        video_features: rows("video"),
        audio_features: rows("audio"),
      },
      "sentence_embedding",
    );
    return normalizedEmbeddingVector(vector);
  }

  return {
    async embed(input) {
      if (input.kind === "text") {
        /** Cutting the end token off with the rest matches how every stored vector was made. */
        const ids = tokenizer
          .encode(input.text)
          .slice(0, EMBEDDING_TOKEN_MAX_LENGTH);
        return vectorOf(ids, "text", new Float32Array(0));
      }
      const features = await withEncoder(mediaEncoder(input), (part) =>
        input.kind === "audio"
          ? encodeSound(part, input.samples)
          : encodeFrames(part, input.frames),
      );
      const prompt = mediaPrompt(
        input.kind,
        features.length / FEATURE_WIDTH,
        input.kind === "audio" ? 1 : input.frames.length,
      );
      return vectorOf(tokenizer.encode(prompt), input.kind, features);
    },
    dispose: async () => {
      tokenizer.close();
      await text.dispose();
      await inTurn("encoder", closeEncoder);
    },
  };
}
