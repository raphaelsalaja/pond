import { z } from "zod";
import {
  loadExploreLayout,
  loadExploreFacets,
  loadExploreNeighbours,
} from "../../core/explore-layout";
import { placeInWorker } from "../../core/explore/host";
import { getDb } from "../../db";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

export const exploreQueries = {
  "explore.layout": query(
    z.object({
      folderId: z.string().min(1).max(200).optional(),
      quick: z.boolean().optional(),
    }),
    async ({ folderId, quick }) =>
      loadExploreLayout(await getDb(), folderId, {
        place: placeInWorker,
        quick,
      }),
  ),
  "explore.neighbours": query(
    z.object({
      saveId: z.string().min(1).max(200),
      folderId: z.string().min(1).max(200).optional(),
      count: z.number().int().min(1).max(64).optional(),
    }),
    async ({ saveId, folderId, count }) => ({
      ids: loadExploreNeighbours(await getDb(), saveId, { folderId, count }),
    }),
  ),
  "explore.facets": query(
    z.object({ folderId: z.string().min(1).max(200).optional() }),
    async ({ folderId }) => loadExploreFacets(await getDb(), { folderId }),
  ),
} satisfies QueryHandlerMap;
