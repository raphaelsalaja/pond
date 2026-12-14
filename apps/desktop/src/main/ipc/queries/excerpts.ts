import { z } from "zod";
import { ExcerptIdSchema } from "../../../shared/excerpt-contracts";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

const service = () => import("../../core/excerpts/service");

export const excerptsQueries = {
  "excerpts.createText": query(
    z.object({
      sourceId: z.string().min(1).max(200),
      markdown: z.string().min(1).max(2_000_000),
      assets: z
        .array(
          z.object({
            token: z.string().regex(/^pond-extract-[a-z0-9]+-\d+$/),
            href: z.string().min(1),
            path: z.string().min(1),
          }),
        )
        .max(500),
      hint: z.number().min(0).max(1).nullable(),
    }),
    async (params) => (await service()).createExcerpt(params),
  ),
  "excerpts.get": query(z.object({ id: ExcerptIdSchema }), async ({ id }) =>
    (await service()).excerptView(id),
  ),
  "excerpts.getMany": query(
    z.object({ ids: z.array(ExcerptIdSchema).max(5000) }),
    async ({ ids }) => (await service()).excerptViews(ids),
  ),
  "excerpts.list": query(
    z.object({
      sourceId: z.string().min(1).max(200).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    async (options) => (await service()).listExcerptViews(options),
  ),
  "excerpts.delete": query(z.object({ id: ExcerptIdSchema }), async ({ id }) =>
    (await service()).deleteExcerpt(id),
  ),
  "excerpts.undoDelete": query(
    z.object({ token: z.string().min(1).max(64) }),
    async ({ token }) => (await service()).undoDeleteExcerpt(token),
  ),
  "excerpts.issues": query(z.object({}), async () =>
    (await service()).excerptIssues(),
  ),
} satisfies QueryHandlerMap;
