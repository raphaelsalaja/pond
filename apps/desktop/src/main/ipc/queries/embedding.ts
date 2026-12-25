import { EmbeddingFilePieceSchema } from "../../../shared/embedding-contracts";
import { receiveEmbeddingFile } from "../../core/query-embeddings";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

export const embeddingQueries = {
  "embedding.receiveFile": query(EmbeddingFilePieceSchema, async (piece) => ({
    next: await receiveEmbeddingFile(piece),
  })),
} satisfies QueryHandlerMap;
