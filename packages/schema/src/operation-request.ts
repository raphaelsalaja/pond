import { z } from "zod";

export const ApiOperationRequestSchema = z.object({
  operation: z.string().min(1),
  /** The Library to run in. Left out, the open one. Added in 2.4. */
  libraryId: z.string().min(1).optional(),
  arguments: z.record(z.string(), z.json()).default({}),
});

export const ApiOperationRunSchema = ApiOperationRequestSchema.extend({
  token: z.string().optional(),
});
