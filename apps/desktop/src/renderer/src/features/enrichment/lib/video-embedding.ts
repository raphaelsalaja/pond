import { cat, RawVideo, RawVideoFrame } from "@huggingface/transformers";
import type { RawImage, Tensor } from "@huggingface/transformers";
import { VIDEO_BATCH_FRAMES } from "@shared/embedding-contracts";
import {
  embeddingDimensions,
  normalizedEmbeddingVector,
} from "@shared/embeddings";

/** The vision encoder's GPU scratch space grows with every frame in a run. It encodes each frame on its own, so this size never changes the vectors. */
const VISION_ENCODER_FRAMES = 2;

interface VisionInputs {
  pixel_values: Tensor;
  pixel_position_ids: Tensor;
}

export interface VisionModel {
  encode_image: (inputs: VisionInputs) => Promise<Tensor>;
}

/** The model runs its vision encoder on a whole video in one go, so its own `encode_image` is swapped for a sliced one while `run` is going. */
async function withSlicedVision<T>(
  model: VisionModel,
  run: () => Promise<T>,
): Promise<T> {
  const original = model.encode_image;
  model.encode_image = async (inputs) => {
    const count = inputs.pixel_values.dims[0] ?? 0;
    const features: Array<Tensor> = [];
    for (let start = 0; start < count; start += VISION_ENCODER_FRAMES) {
      const range = [start, Math.min(start + VISION_ENCODER_FRAMES, count)];
      features.push(
        await original.call(model, {
          pixel_values: inputs.pixel_values.slice(range),
          pixel_position_ids: inputs.pixel_position_ids.slice(range),
        }),
      );
    }
    return cat(features);
  };
  try {
    return await run();
  } finally {
    model.encode_image = original;
  }
}

/** Embeds the frames in batches and returns the normalized mean, weighted by each batch's frame count. */
export async function embedInBatches<Frame>(
  frames: Array<Frame>,
  embedBatch: (batch: Array<Frame>) => Promise<Float32Array>,
): Promise<Float32Array> {
  if (frames.length === 0) throw new Error("Video has no frames");
  const combined = new Float32Array(embeddingDimensions());
  for (let start = 0; start < frames.length; start += VIDEO_BATCH_FRAMES) {
    const batch = frames.slice(start, start + VIDEO_BATCH_FRAMES);
    const vector = await embedBatch(batch);
    const weight = batch.length / frames.length;
    for (let index = 0; index < combined.length; index += 1) {
      combined[index] = (combined[index] ?? 0) + (vector[index] ?? 0) * weight;
    }
  }
  return Float32Array.from(normalizedEmbeddingVector(combined));
}

export function embedVideoFrames(
  frames: Array<{ image: RawImage; timestamp: number }>,
  duration: number,
  model: VisionModel,
  embedBatch: (video: RawVideo) => Promise<Float32Array>,
): Promise<Float32Array> {
  return embedInBatches(frames, (batch) => {
    const first = batch[0]?.timestamp ?? 0;
    const last = batch.at(-1)?.timestamp ?? first;
    const video = new RawVideo(
      batch.map(
        (frame) => new RawVideoFrame(frame.image, frame.timestamp - first),
      ),
      Math.min(duration - first, last - first + 1),
    );
    return withSlicedVision(model, () => embedBatch(video));
  });
}
