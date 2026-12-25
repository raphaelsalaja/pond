import { z } from "zod";

export type ModelProcessRequest<Body> = Body & { id: number };

export type ModelProcessResponse<Result> =
  | { id: number; ok: true; result: Result }
  | { id: number; ok: false; error: string };

export function modelProcessResponse<Result>(result: z.ZodType<Result>) {
  return z.discriminatedUnion("ok", [
    z.object({ id: z.number().int(), ok: z.literal(true), result }),
    z.object({ id: z.number().int(), ok: z.literal(false), error: z.string() }),
  ]);
}
