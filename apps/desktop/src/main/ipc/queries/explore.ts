import { z } from "zod";
import { loadExploreLayout } from "../../core/explore-layout";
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
} satisfies QueryHandlerMap;
