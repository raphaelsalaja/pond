import { z } from "zod";
import { modelProcessResponse } from "../model-process/contract";

const EmbeddingRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("open"),
    cacheDir: z.string(),
    modelDir: z.string(),
  }),
  z.object({ type: z.literal("embed"), text: z.string() }),
]);
export type EmbeddingRequest = z.infer<typeof EmbeddingRequestSchema>;

export const EmbeddingWorkerRequestSchema = z.intersection(
  z.object({ id: z.number().int() }),
  EmbeddingRequestSchema,
);

/** The vector of an embedded text. Opening the model answers with an empty one. */
const EmbeddingVectorSchema = z.array(z.number());
export type EmbeddingVector = z.infer<typeof EmbeddingVectorSchema>;

export const EmbeddingWorkerResponseSchema = modelProcessResponse(
  EmbeddingVectorSchema,
);
