import {
  embeddingDocument,
  embeddingSearchQuery,
  textEmbeddingVersion,
} from "@shared/embeddings";
import {
  inferEmbedText,
  inferEmbedTexts,
} from "@/features/enrichment/lib/inference-client";

export function embedModelVersion(): string {
  return textEmbeddingVersion();
}

export function embedDocument(
  title: string | null,
  text: string,
): Promise<Float32Array> {
  return inferEmbedText(embeddingDocument(title, text));
}

export function embedSearchQueries(
  texts: Array<string>,
): Promise<Array<Float32Array>> {
  return inferEmbedTexts(texts.map(embeddingSearchQuery));
}
