import { z } from "zod";

/** A null text only opens the model, so a damaged file fails before anything waits on a search. */
export const EmbeddingRequestSchema = z.object({
  id: z.number(),
  root: z.string().min(1),
  text: z.string().nullable(),
});
export type EmbeddingRequest = z.infer<typeof EmbeddingRequestSchema>;

export const EmbeddingResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    id: z.number(),
    ok: z.literal(true),
    vector: z.array(z.number()),
  }),
  z.object({ id: z.number(), ok: z.literal(false), error: z.string() }),
]);
export type EmbeddingResponse = z.infer<typeof EmbeddingResponseSchema>;
