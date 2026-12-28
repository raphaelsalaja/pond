import { z } from "zod";
import { EmbeddingMediaSchema } from "../../../shared/embedding-contracts";

/** Text already carries its task prompt. */
const EmbeddingInputSchema = z.union([
  z.object({ kind: z.literal("text"), text: z.string() }),
  EmbeddingMediaSchema,
]);
export type EmbeddingInput = z.infer<typeof EmbeddingInputSchema>;

/** A null input only opens the model, so a damaged file fails before anything waits on a search. */
export const EmbeddingRequestSchema = z.object({
  id: z.number(),
  root: z.string().min(1),
  input: EmbeddingInputSchema.nullable(),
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

/** Where an encoder opened. The CPU takes seconds for each picture, so it comes with the reason the GPU was no use. */
export const EncoderDeviceSchema = z.object({
  encoder: z.enum(["vision", "audio"]),
  device: z.enum(["gpu", "cpu"]),
  cause: z.string().optional(),
});
export type EncoderDevice = z.infer<typeof EncoderDeviceSchema>;

export const EmbeddingMessageSchema = z.union([
  EmbeddingResponseSchema,
  EncoderDeviceSchema,
]);
export type EmbeddingMessage = z.infer<typeof EmbeddingMessageSchema>;
