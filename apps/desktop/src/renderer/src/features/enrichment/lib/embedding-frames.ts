import { Gemma4ImageProcessor } from "@huggingface/transformers";
import type { RawImage } from "@huggingface/transformers";
import { FRAME_TOKENS } from "@shared/embedding-contracts";
import type { EmbeddingFrame } from "@shared/embedding-contracts";
import { z } from "zod";
import { resizePicture } from "./picture-pixels";

const PatchesSchema = z.object({
  pixel_values: z.object({ data: z.instanceof(Float32Array) }),
  image_position_ids: z.object({ data: z.instanceof(BigInt64Array) }),
});

/**
 * Sizes pictures and cuts them into patches the way the model's own processor does, one at a time.
 * Without rescaling, every colour is still a whole number, so a byte holds it exactly.
 */
export async function embeddingFrames(
  images: ReadonlyArray<RawImage>,
  kind: keyof typeof FRAME_TOKENS,
): Promise<Array<EmbeddingFrame>> {
  const processor = new Gemma4ImageProcessor({
    max_soft_tokens: FRAME_TOKENS[kind],
    do_rescale: false,
  });
  const frames: Array<EmbeddingFrame> = [];
  for (const image of images) {
    /** The processor picks the size and asks the picture itself for it. */
    image.resize = async (width, height) =>
      resizePicture(image, Number(width), Number(height));
    const { pixel_values, image_position_ids } = PatchesSchema.parse(
      await processor(image),
    );
    frames.push({
      pixels: Uint8Array.from(pixel_values.data),
      positions: BigInt64Array.from(image_position_ids.data),
    });
  }
  return frames;
}
