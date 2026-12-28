import type { RawImage } from "@huggingface/transformers";
import { mediaEmbeddingVersion } from "@shared/embeddings";
import { unitCosine } from "@/shared/lib/vector";
import { createClassificationLabelCache } from "./classification-label-cache";
import { embedMedia, embedTexts, hasModelProcess } from "./embeddings";
import {
  inferClipImage,
  inferEmbedAudio,
  inferEmbedVideoFrames,
  inferFrames,
} from "./inference-client";
import type { VideoEmbeddingFrame } from "./inference-client";

export function mediaModelVersion(): string {
  return mediaEmbeddingVersion();
}

const AESTHETIC_LABELS = [
  "minimalist",
  "maximalist",
  "vintage",
  "modern",
  "brutalist",
  "colorful",
  "monochrome",
  "dark",
  "bright",
  "illustration",
  "photograph",
  "3d render",
  "diagram",
  "screenshot",
  "typography",
];
const AESTHETIC_THRESHOLD = 0.2;
const MAX_AESTHETIC_LABELS = 3;

const classificationLabels = createClassificationLabelCache(embedTexts);

export async function mediaImageEmbedding(
  image: RawImage,
): Promise<Float32Array> {
  if (!(await hasModelProcess())) return inferClipImage(image);
  const frames = await inferFrames([image], "image");
  return embedMedia({ kind: "image", frames });
}

export async function mediaAudioEmbedding(
  audio: Float32Array,
): Promise<Float32Array> {
  if (!(await hasModelProcess())) return inferEmbedAudio(audio);
  return embedMedia({ kind: "audio", samples: audio.slice() });
}

export async function mediaVideoEmbedding(
  frames: Array<VideoEmbeddingFrame>,
  duration: number,
): Promise<Float32Array> {
  if (!(await hasModelProcess())) {
    return inferEmbedVideoFrames(frames, duration);
  }
  /** Loaded late, because it brings transformers.js, which is too big for the window to open with. */
  const { embedInBatches } = await import("./video-embedding");
  return embedInBatches(frames, async (batch) => {
    const images = batch.map(({ image }) => image);
    return embedMedia({
      kind: "video",
      frames: await inferFrames(images, "video"),
    });
  });
}

export async function clipAesthetic(image: RawImage): Promise<Array<string>> {
  return vectorAesthetic(await mediaImageEmbedding(image));
}

/** The labels closest to a vector `mediaImageEmbedding` made. */
export async function vectorAesthetic(
  vector: Float32Array,
): Promise<Array<string>> {
  const labelVectors = await classificationLabels.embed(AESTHETIC_LABELS);
  return AESTHETIC_LABELS.flatMap((label, index) => {
    const score = unitCosine(vector, labelVectors[index] ?? new Float32Array());
    return score >= AESTHETIC_THRESHOLD ? [{ label, score }] : [];
  })
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_AESTHETIC_LABELS)
    .map((result) => result.label);
}
