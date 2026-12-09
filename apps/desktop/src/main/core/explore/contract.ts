import { z } from "zod";

/** What main asks the layout worker for: one scope's Saves, oldest first, laid out for these embedding models. */
export const ExploreWorkerRequestSchema = z.object({
  dbPath: z.string().min(1),
  scope: z.string().min(1),
  models: z.object({ text: z.string(), clip: z.string() }),
  ids: z.array(z.string()),
});
export type ExploreWorkerRequest = z.infer<typeof ExploreWorkerRequestSchema>;

export const ExploreWorkerResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    result: z.object({
      full: z.boolean(),
      placed: z.number(),
      pending: z.number(),
      aligned: z.number(),
      readMs: z.number(),
      computeMs: z.number(),
      writeMs: z.number(),
    }),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type ExploreWorkerResponse = z.infer<typeof ExploreWorkerResponseSchema>;
