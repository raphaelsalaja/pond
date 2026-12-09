import { z } from "zod";
import { loadExploreLayout } from "../../core/explore-layout";
import { placeInWorker } from "../../core/explore/host";
import { getDb } from "../../db";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

export const exploreQueries = {
  "explore.layout": query(
    z.object({ folderId: z.string().min(1).max(200).optional() }),
    async ({ folderId }) =>
      loadExploreLayout(await getDb(), folderId, placeInWorker),
  ),
} satisfies QueryHandlerMap;
