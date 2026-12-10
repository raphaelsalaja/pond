import { embeddingClassificationLabel } from "@shared/embeddings";

type EmbedTexts = (texts: Array<string>) => Promise<Array<Float32Array>>;

interface ClassificationLabelCache {
  embed(labels: Array<string>): Promise<Array<Float32Array>>;
  clear(): void;
}

export function createClassificationLabelCache(
  embedTexts: EmbedTexts,
): ClassificationLabelCache {
  const cache = new Map<string, Promise<Array<Float32Array>>>();

  return {
    embed(labels) {
      const prompts = labels.map(embeddingClassificationLabel);
      const key = JSON.stringify(prompts);
      const existing = cache.get(key);
      if (existing) return existing;
      const loading = embedTexts(prompts);
      cache.set(key, loading);
      loading.catch(() => {
        if (cache.get(key) === loading) cache.delete(key);
      });
      return loading;
    },
    clear() {
      cache.clear();
    },
  };
}
