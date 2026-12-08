import { classifyLibraryFile } from "@shared/file-format";
import {
  embedDocument,
  embedModelVersion,
  saveEmbeddingText,
} from "@/features/enrichment/lib/embeddings";
import { setEmbedding } from "@/features/enrichment/state/embedding-store";
import type { Save } from "@/features/saves/types";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import type { Enricher } from "../types";

function hasPdf(save: Save): boolean {
  return (save.files ?? []).some(
    (file) =>
      classifyLibraryFile(file.path, file.mimeType).previewKind === "pdf",
  );
}

/** A PDF's text is read in the main process, so its start is fetched and embedded with the Save's other text. */
async function documentExcerpt(save: Save): Promise<string | null> {
  if (!hasPdf(save)) return null;
  const { text } = await window.pond.query("saves.documentExcerpt", {
    id: save.id,
  });
  return text;
}

export const textEmbeddingEnricher: Enricher = {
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
    return save.embeddingModel !== embedModelVersion();
  },
  async run(save: Save) {
    const text = saveEmbeddingText({
      ...save,
      documentText: await documentExcerpt(save),
    });
    if (!save.title?.trim() && !text) return null;
    const vec = await embedDocument(save.title, text);
    const model = embedModelVersion();
    setEmbedding(save.id, vec, model);
    return { optimistic: { embeddingModel: model } };
  },
};
