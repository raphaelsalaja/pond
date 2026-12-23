/// <reference lib="webworker" />
import { RawImage } from "@huggingface/transformers";
import {
  EMBEDDING_MODEL,
  IMAGE_MODEL,
  TRANSCRIPTION_MODEL,
} from "@shared/on-device-models";
import {
  coreClipAesthetic,
  coreClipImage,
  coreEmbedAudio,
  coreEmbedText,
  coreEmbedTexts,
  coreEmbedVideoFrames,
  coreFlorence,
  coreSensitiveContent,
  coreTranscribe,
  coreVectorAesthetic,
  disposeInferenceModels,
} from "./inference-core";
import type {
  InferenceRequest,
  InferenceResponse,
  InferenceResult,
  SerializedImage,
} from "./inference-protocol";
import { pruneModelCaches, TRANSFORMERS_CACHE } from "./model-cache";
import {
  SENSITIVE_CONTENT_MODEL_CACHE,
  SENSITIVE_CONTENT_MODEL_URL,
} from "./sensitive-content-contract";

declare const self: DedicatedWorkerGlobalScope;

function toRawImage(s: SerializedImage): RawImage {
  return new RawImage(
    new Uint8ClampedArray(s.data),
    s.width,
    s.height,
    s.channels,
  );
}

async function handle(
  req: InferenceRequest,
): Promise<{ result: InferenceResult; transfer: Array<Transferable> }> {
  switch (req.op) {
    case "dispose":
      await disposeInferenceModels();
      return { result: "", transfer: [] };
    case "florence":
      return {
        result: await coreFlorence(toRawImage(req.image), req.task),
        transfer: [],
      };
    case "clipImage": {
      const vec = await coreClipImage(toRawImage(req.image));
      return { result: vec, transfer: [vec.buffer] };
    }
    case "clipAesthetic":
      return {
        result: await coreClipAesthetic(toRawImage(req.image), req.labels),
        transfer: [],
      };
    case "vectorAesthetic":
      return {
        result: await coreVectorAesthetic(req.vector, req.labels),
        transfer: [],
      };
    case "sensitiveContent":
      return {
        result: await coreSensitiveContent(req.images.map(toRawImage)),
        transfer: [],
      };
    case "embedText": {
      const vec = await coreEmbedText(req.text);
      return { result: vec, transfer: [vec.buffer] };
    }
    case "embedTexts": {
      const vecs = await coreEmbedTexts(req.texts);
      return { result: vecs, transfer: vecs.map((v) => v.buffer) };
    }
    case "embedAudio": {
      const vec = await coreEmbedAudio(req.audio);
      return { result: vec, transfer: [vec.buffer] };
    }
    case "embedVideoFrames": {
      const vec = await coreEmbedVideoFrames(
        req.frames.map((frame) => ({
          image: toRawImage(frame.image),
          timestamp: frame.timestamp,
        })),
        req.duration,
      );
      return { result: vec, transfer: [vec.buffer] };
    }
    case "transcribe":
      return {
        result: await coreTranscribe(req.audio),
        transfer: [],
      };
  }
}

/** A model update leaves the previous revision's files behind; they never load again. */
void pruneModelCaches({
  storage: self.caches,
  names: [TRANSFORMERS_CACHE, SENSITIVE_CONTENT_MODEL_CACHE],
  current: {
    models: [EMBEDDING_MODEL, IMAGE_MODEL, TRANSCRIPTION_MODEL],
    files: [SENSITIVE_CONTENT_MODEL_URL],
  },
}).catch((cause: unknown) => {
  // oxlint-disable-next-line no-console -- runs in the inference Web Worker, which has no electron-log bridge
  console.warn("[inference] model cache cleanup failed", cause);
});

let execution = Promise.resolve();
self.onmessage = (event: MessageEvent<InferenceRequest>) => {
  const req = event.data;
  execution = execution.then(async () => {
    try {
      const { result, transfer } = await handle(req);
      const response: InferenceResponse = { id: req.id, ok: true, result };
      self.postMessage(response, transfer);
    } catch (error) {
      const response: InferenceResponse = {
        id: req.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      self.postMessage(response);
    }
  });
};
