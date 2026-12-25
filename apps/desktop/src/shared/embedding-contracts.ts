import { z } from "zod";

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
}

export interface EmbeddingQueryResults {
  /** Where the next piece goes, or null once the window can delete its copy. */
  "embedding.receiveFile": { next: number | null };
}
