import { saveEmbeddingText } from "@shared/embeddings";
import type { SavesReadQueryResults } from "@shared/saves-read-contracts";
import {
  embedDocument,
  embedModelVersion,
} from "@/features/enrichment/lib/embeddings";
import { setEmbedding } from "@/features/enrichment/state/embedding-store";
import type { Save } from "@/features/saves/types";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import type { Enricher } from "../types";

export interface TextEmbeddingDependencies {
  /** The main process holds the transcript and document text, so it builds the text and its fingerprint. */
  readInput(id: string): Promise<SavesReadQueryResults["saves.embeddingInput"]>;
  embedDocument(title: string | null, text: string): Promise<Float32Array>;
  /** Resolves to the input the main process recorded with the vector. */
  setEmbedding(
    id: string,
    vec: Float32Array,
    model: string,
    input: string,
  ): Promise<string | null>;
}

export function createTextEmbeddingEnricher(
  deps: TextEmbeddingDependencies,
): Enricher {
  return {
    id: "textEmbedding",
    dependsOn: ["caption", "ocr", "transcript"],
    enabled: () => getPrefsSnapshot()?.ai?.semanticSearch === true,
    eligible(save: Save) {
      if (save.status !== "complete" || save.deletedAt !== null) {
        return false;
      }
      if (!save.title?.trim() && !saveEmbeddingText(save)) {
        return false;
      }
      /** The main process clears the recorded input when the text the vector was built from changes. */
      return (
        save.embeddingModel !== embedModelVersion() || !save.embeddingInput
      );
    },
    async run(save: Save) {
      const { title, text, input } = await deps.readInput(save.id);
      if (input === null || (!title?.trim() && !text)) return null;
      const vec = await deps.embedDocument(title, text);
      const model = embedModelVersion();
      const embeddingInput = await deps.setEmbedding(
        save.id,
        vec,
        model,
        input,
      );
      return { optimistic: { embeddingModel: model, embeddingInput } };
    },
  };
}

export const textEmbeddingEnricher = createTextEmbeddingEnricher({
  readInput: (id) => window.pond.query("saves.embeddingInput", { id }),
  embedDocument,
  setEmbedding,
});
