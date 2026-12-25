import { describe, expect, it } from "vitest";
import {
  EmbeddingFilePieceSchema,
  EmbeddingMediaSchema,
  FRAME_TOKENS,
  MAX_EMBEDDING_AUDIO_SAMPLES,
  MODEL_PIECE_BYTES,
  PATCH_VALUES,
  PATCHES_PER_TOKEN,
  VIDEO_BATCH_FRAMES,
} from "./embedding-contracts";
import type { EmbeddingMedia } from "./embedding-contracts";

function frame(kind: keyof typeof FRAME_TOKENS, missing = 0) {
  const patches = FRAME_TOKENS[kind] * PATCHES_PER_TOKEN;
  return {
    pixels: new Uint8Array(patches * PATCH_VALUES - missing),
    positions: new BigInt64Array(patches * 2),
  };
}

function accepts(media: EmbeddingMedia): boolean {
  return EmbeddingMediaSchema.safeParse(media).success;
}

describe("what the model's process takes", () => {
  it("takes a picture of exactly the encoder's size", () => {
    expect(accepts({ kind: "image", frames: [frame("image")] })).toBe(true);
    expect(accepts({ kind: "image", frames: [frame("image", 1)] })).toBe(false);
    expect(accepts({ kind: "image", frames: [frame("video")] })).toBe(false);
  });

  it("takes one batch of a video at most", () => {
    const frames = Array.from({ length: VIDEO_BATCH_FRAMES + 1 }, () =>
      frame("video"),
    );
    expect(accepts({ kind: "video", frames })).toBe(false);
    expect(accepts({ kind: "video", frames: frames.slice(1) })).toBe(true);
    expect(accepts({ kind: "video", frames: [] })).toBe(false);
  });

  it("takes thirty seconds of sound at most", () => {
    const samples = new Float32Array(MAX_EMBEDDING_AUDIO_SAMPLES + 1);
    expect(accepts({ kind: "audio", samples })).toBe(false);
    expect(accepts({ kind: "audio", samples: samples.subarray(1) })).toBe(true);
    expect(accepts({ kind: "audio", samples: new Float32Array() })).toBe(false);
  });

  it("takes a model file only in bounded pieces", () => {
    const piece = { file: "config.json", offset: 0 };
    const bytes = new Uint8Array(MODEL_PIECE_BYTES + 1);
    expect(
      EmbeddingFilePieceSchema.safeParse({ ...piece, bytes }).success,
    ).toBe(false);
  });
});
