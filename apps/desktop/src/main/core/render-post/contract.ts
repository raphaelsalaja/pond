import type {
  BlueskyPost,
  RenderOptions,
  ThreadsPost,
  XPost,
} from "@pond/render";
import { z } from "zod";

/** Posts are built in main from a parsed Capture, so the worker trusts their shape. */
const RenderOptionsSchema = z.custom<RenderOptions>();

export const PostRenderRequestSchema = z.discriminatedUnion("source", [
  z.object({
    id: z.number().int(),
    source: z.literal("twitter"),
    post: z.custom<XPost>(),
    options: RenderOptionsSchema,
  }),
  z.object({
    id: z.number().int(),
    source: z.literal("bluesky"),
    post: z.custom<BlueskyPost>(),
    options: RenderOptionsSchema,
  }),
  z.object({
    id: z.number().int(),
    source: z.literal("threads"),
    post: z.custom<ThreadsPost>(),
    options: RenderOptionsSchema,
  }),
]);

export type PostRenderRequest = z.infer<typeof PostRenderRequestSchema>;
export type PostRenderJob = PostRenderRequest extends infer Request
  ? Request extends { id: number }
    ? Omit<Request, "id">
    : never
  : never;

export const PostRenderResponseSchema = z.discriminatedUnion("status", [
  z.object({
    id: z.number().int(),
    status: z.literal("rendered"),
    png: z.instanceof(Uint8Array),
    width: z.number(),
    height: z.number(),
    warnings: z.array(z.string()),
  }),
  /** The post itself failed; the worker is still usable but is replaced anyway. */
  z.object({
    id: z.number().int(),
    status: z.literal("failed"),
    error: z.string(),
  }),
  /** The wasm or its fonts could not load, so no later render can succeed either. */
  z.object({
    id: z.number().int(),
    status: z.literal("unavailable"),
    error: z.string(),
  }),
]);

export type PostRenderResponse = z.infer<typeof PostRenderResponseSchema>;
