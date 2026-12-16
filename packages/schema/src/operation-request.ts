import { z } from "zod";

export const ApiOperationRequestSchema = z.object({
  operation: z.string().min(1),
  arguments: z.record(z.string(), z.json()).default({}),
});

export const ApiOperationRunSchema = ApiOperationRequestSchema.extend({
  token: z.string().optional(),
});
