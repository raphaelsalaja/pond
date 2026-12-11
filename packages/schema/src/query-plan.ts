/**
 * Query-plan IR: a validated filter.
 * Intentionally not a general program: only this typed step exists, so a model can never make the app execute arbitrary logic.
 */

import { z } from "zod";

/**
 * Lenient parse of untrusted model output: `filter` passes through as unknown and is re-validated by the
 * renderer's validateQuery. Unknown extra keys are stripped.
 */
export const rawQueryPlanSchema = z.object({
  filter: z.unknown().optional(),
});

export type RawQueryPlan = z.infer<typeof rawQueryPlanSchema>;
