import { z } from "zod";
import {
  EmbeddingFilePieceSchema,
  EmbeddingMediaSchema,
  EmbeddingTextsSchema,
} from "../../../shared/embedding-contracts";
import {
  embedMediaForIndex,
  embedTexts,
  INDEXES_IN_MODEL_PROCESS,
  receiveEmbeddingFile,
} from "../../core/query-embeddings";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

/** What the window that indexes a Library asks of the model's own process. */
export const embeddingQueries = {
  "embedding.available": () => INDEXES_IN_MODEL_PROCESS,

  "embedding.receiveFile": query(EmbeddingFilePieceSchema, async (piece) => ({
    next: await receiveEmbeddingFile(piece),
  })),

  "embedding.embedTexts": query(EmbeddingTextsSchema, async ({ texts }) => ({
    vectors: (await embedTexts(texts)).map((vector) =>
      Float32Array.from(vector),
    ),
  })),

  "embedding.embedMedia": query(
    z.object({ media: EmbeddingMediaSchema }),
    async ({ media }) => ({
      vector: Float32Array.from(await embedMediaForIndex(media)),
    }),
  ),
} satisfies QueryHandlerMap;
