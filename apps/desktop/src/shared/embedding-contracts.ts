import { z } from "zod";

/** 16 by 16 pixels, three colours each. */
export const PATCH_VALUES = 768;
/** The vision encoder turns nine patches into one token. The model takes a picture as 280 tokens and a video's frame as 140. */
export const PATCHES_PER_TOKEN = 9;
export const FRAME_TOKENS = { image: 280, video: 140 } as const;
/** Frames in a batch attend to each other in the text model, so changing this size changes the stored vectors. */
export const VIDEO_BATCH_FRAMES = 16;
/** The vision encoder's GPU scratch space grows with every frame in a run. It encodes each frame on its own, so this size never changes the vectors. */
export const VISION_ENCODER_FRAMES = 2;
/** 30 seconds at 16 kHz. */
export const MAX_EMBEDDING_AUDIO_SAMPLES = 480_000;

function frameSchema(kind: keyof typeof FRAME_TOKENS) {
  const patches = FRAME_TOKENS[kind] * PATCHES_PER_TOKEN;
  return z.object({
    /** Colours as bytes, a quarter of the size of the numbers the encoder reads. */
    pixels: z
      .instanceof(Uint8Array)
      .refine((pixels) => pixels.length === patches * PATCH_VALUES),
    /** Each patch's column and row, or -1 where the picture has no patch. */
    positions: z
      .instanceof(BigInt64Array)
      .refine((positions) => positions.length === patches * 2),
  });
}

/** A picture, up to sixteen frames of a video, or a sound, cut to what the model takes. */
export const EmbeddingMediaSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("image"),
    frames: z.array(frameSchema("image")).length(1),
  }),
  z.object({
    kind: z.literal("video"),
    frames: z.array(frameSchema("video")).min(1).max(VIDEO_BATCH_FRAMES),
  }),
  z.object({
    kind: z.literal("audio"),
    samples: z
      .instanceof(Float32Array)
      .refine(
        ({ length }) => length > 0 && length <= MAX_EMBEDDING_AUDIO_SAMPLES,
      ),
  }),
]);
export type EmbeddingMedia = z.infer<typeof EmbeddingMediaSchema>;
export type EmbeddingFrame = Extract<
  EmbeddingMedia,
  { frames: unknown }
>["frames"][number];

export const EmbeddingTextsSchema = z.object({
  texts: z.array(z.string().max(1_000_000)).max(64),
});

export const MODEL_PIECE_BYTES = 8 * 1024 * 1024;

export const EmbeddingFilePieceSchema = z.object({
  file: z.string().max(200),
  offset: z.number().int().nonnegative(),
  bytes: z
    .instanceof(Uint8Array)
    .refine(({ byteLength }) => byteLength <= MODEL_PIECE_BYTES),
});
export type EmbeddingFilePiece = z.infer<typeof EmbeddingFilePieceSchema>;

export interface EmbeddingQueryInputs {
  "embedding.receiveFile": EmbeddingFilePiece;
  "embedding.embedTexts": z.infer<typeof EmbeddingTextsSchema>;
  "embedding.embedMedia": { media: EmbeddingMedia };
}

export interface EmbeddingQueryResults {
  /** Where the next piece goes, or null once the window can delete its copy. */
  "embedding.receiveFile": { next: number | null };
  "embedding.embedTexts": { vectors: Array<Float32Array> };
  "embedding.embedMedia": { vector: Float32Array };
}
