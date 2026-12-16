import { RawImage, Tensor } from "@huggingface/transformers";
import type { RawVideo } from "@huggingface/transformers";
import { embeddingDimensions } from "@shared/embeddings";
import { describe, expect, it } from "vitest";
import { embedVideoFrames } from "./video-embedding";
import type { VisionModel } from "./video-embedding";

function testFrames(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    image: new RawImage(new Uint8ClampedArray([index, 0, 0, 255]), 1, 1, 4),
    timestamp: index,
  }));
}

function range(start: number, end: number): Array<number> {
  return Array.from({ length: end - start }, (_, index) => start + index);
}

/** Works like EmbeddingGemma 2: one `encode_image` call for the whole batch, whose features then go to the text model. */
function testModel() {
  const visionRuns: Array<number> = [];
  const textRuns: Array<Array<number>> = [];
  const model: VisionModel = {
    async encode_image({ pixel_values, pixel_position_ids }) {
      expect(pixel_position_ids.dims[0]).toBe(pixel_values.dims[0]);
      visionRuns.push(pixel_values.dims[0] ?? 0);
      return pixel_values.clone();
    },
  };
  const embedBatch = async (video: RawVideo): Promise<Float32Array> => {
    const count = video.frames.length;
    /** Each frame's features are its own number, so the text model's input shows which frames it got. */
    const features = await model.encode_image({
      pixel_values: new Tensor(
        "float32",
        Float32Array.from(video.frames, (frame) => frame.image.data[0] ?? 0),
        [count, 1],
      ),
      pixel_position_ids: new Tensor("int64", new BigInt64Array(count), [
        count,
        1,
      ]),
    });
    textRuns.push(Array.from(features.data, Number));
    return new Float32Array(embeddingDimensions()).fill(1);
  };
  return { embedBatch, model, textRuns, visionRuns };
}

describe("video embedding memory", () => {
  it("encodes at most two frames at a time, however long the video is", async () => {
    const { embedBatch, model, visionRuns } = testModel();

    await embedVideoFrames(testFrames(32), 32, model, embedBatch);

    expect(visionRuns).toEqual(Array.from({ length: 16 }, () => 2));
  });

  it("still gives the text model sixteen frames in order, so stored vectors stay valid", async () => {
    const { embedBatch, model, textRuns } = testModel();

    await embedVideoFrames(testFrames(21), 21, model, embedBatch);

    expect(textRuns).toEqual([range(0, 16), range(16, 21)]);
  });

  it("restores the model's own vision encoder, also after a failed run", async () => {
    const { model } = testModel();
    const original = model.encode_image;

    await expect(
      embedVideoFrames(testFrames(1), 1, model, async () => {
        throw new Error("inference failed");
      }),
    ).rejects.toThrow("inference failed");

    expect(model.encode_image).toBe(original);
  });
});
