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
import {
  clipEmbeddingVersion,
  EMBEDDING_TOKEN_MAX_LENGTH,
  EMBEDDING_TOKENIZER_OPTIONS,
  embeddingClassificationLabel,
  embeddingClusterText,
  embeddingCodeQuery,
  embeddingDimensions,
  embeddingDocument,
  embeddingFactClaim,
  embeddingSearchQuery,
  embeddingSimilarityText,
  mediaEmbeddingVersion,
  normalizedEmbeddingVector,
  SAVE_EMBEDDING_CHAR_LIMIT,
  saveEmbeddingBody,
  saveEmbeddingText,
  textEmbeddingVersion,
  tokenizeEmbeddingTexts,
} from "./embeddings";
import { EMBEDDING_MODEL } from "./on-device-models";

describe("EmbeddingGemma 2 input contracts", () => {
  it("formats asymmetric search inputs", () => {
    expect(embeddingSearchQuery("  black   cats  ")).toBe(
      "task: search result | query: black cats",
    );
    expect(embeddingDocument("  A title ", " Body   copy ")).toBe(
      "title: A title | text: Body copy",
    );
    expect(embeddingDocument(null, "Body")).toBe("title: none | text: Body");
  });

  it("formats classification labels", () => {
    expect(embeddingClassificationLabel("  screen shot ")).toBe(
      "task: classification | query: screen shot",
    );
    expect(embeddingSimilarityText("  black   cats ")).toBe(
      "task: sentence similarity | query: black cats",
    );
  });

  it("formats discovery tasks", () => {
    expect(embeddingCodeQuery("  parse   a URL ")).toBe(
      "task: code retrieval | query: parse a URL",
    );
    expect(embeddingFactClaim(" The file was  edited yesterday ")).toBe(
      "task: fact checking | query: The file was edited yesterday",
    );
    expect(embeddingClusterText("  Design   systems ")).toBe(
      "task: clustering | query: Design systems",
    );
  });

  it("identifies persisted vectors by task, dimension, and preprocessing", () => {
    expect(embeddingDimensions()).toBe(768);
    expect(textEmbeddingVersion()).toContain(":document:768:");
    expect(mediaEmbeddingVersion()).toContain(":media:768:");
    expect(mediaEmbeddingVersion()).toContain(
      "audio-mono16k-30s+video-1fps-32f-32s+normalized-mean-v1",
    );
    expect(clipEmbeddingVersion()).toBe(mediaEmbeddingVersion());
  });

  it("versions text and image preprocessing independently", () => {
    expect(textEmbeddingVersion()).not.toBe(clipEmbeddingVersion());
    expect(textEmbeddingVersion()).toContain(EMBEDDING_MODEL.revision);
    expect(clipEmbeddingVersion()).toContain(EMBEDDING_MODEL.revision);
  });

  it("passes an explicit Gemma context length so truncation can apply", () => {
    let options: unknown;
    tokenizeEmbeddingTexts(
      (texts, tokenizerOptions) => {
        options = tokenizerOptions;
        return texts;
      },
      ["long query"],
    );
    expect(options).toEqual({
      padding: true,
      truncation: true,
      max_length: EMBEDDING_TOKEN_MAX_LENGTH,
    });
    expect(EMBEDDING_TOKENIZER_OPTIONS.max_length).toBe(2048);
  });

  it("accepts only finite, non-zero 768-dimensional model output", () => {
    const normalized = normalizedEmbeddingVector(
      Float32Array.from({ length: 768 }, (_, index) => (index === 0 ? 3 : 0)),
    );
    expect(normalized).toHaveLength(768);
    expect(normalized[0]).toBe(1);

    expect(() => normalizedEmbeddingVector([1, 0])).toThrow(
      "expected 768 dimensions",
    );
    expect(() => normalizedEmbeddingVector(new Float32Array(768))).toThrow(
      "zero magnitude",
    );
    const invalid = new Float32Array(768);
    invalid[0] = Number.NaN;
    expect(() => normalizedEmbeddingVector(invalid)).toThrow(
      "non-finite value",
    );
  });
});

describe("save embedding text", () => {
  it("caps caption, OCR, and transcript the same way as the body", () => {
    const ocrText = "word ".repeat(SAVE_EMBEDDING_CHAR_LIMIT);
    const save = {
      description: "a bowl",
      notes: null,
      author: null,
      tags: ["ceramic"],
    };
    const body = saveEmbeddingBody(save);
    const text = saveEmbeddingText({ ...save, ocrText });
    const extra = text.slice(body.length + " \u2014 ".length);
    expect(body.length).toBeLessThanOrEqual(SAVE_EMBEDDING_CHAR_LIMIT);
    expect(extra.length).toBe(SAVE_EMBEDDING_CHAR_LIMIT);
    expect(extra.length).toBeLessThan(ocrText.length);
  });

  it("embeds a PDF's document text after the Save's own text", () => {
    const text = saveEmbeddingText({
      description: "a manual",
      notes: null,
      author: null,
      tags: [],
      caption: "cover page",
      documentText: "Chapter one",
    });
    expect(text).toBe("a manual \u2014 cover page \u2014 Chapter one");
  });
});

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
