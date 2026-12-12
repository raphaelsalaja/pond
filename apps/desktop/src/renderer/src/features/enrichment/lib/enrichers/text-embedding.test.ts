import { describe, expect, it } from "vitest";
import { embedModelVersion } from "@/features/enrichment/lib/embeddings";
import type { Save } from "@/features/saves/types";
import { createTextEmbeddingEnricher } from "./text-embedding";
import type { TextEmbeddingDependencies } from "./text-embedding";

function save(overrides: Partial<Save> = {}): Save {
  return {
    id: "save-1",
    source: "local",
    sourceId: "source-1",
    url: "",
    title: "Receipt",
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: "image",
    files: [],
    tags: [],
    status: "complete",
    embeddingModel: embedModelVersion(),
    embeddingInput: "input-1",
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

interface Recorded {
  embedded: Array<[string | null, string]>;
  stored: Array<{ id: string; model: string; input: string }>;
}

function dependencies(
  input: Awaited<ReturnType<TextEmbeddingDependencies["readInput"]>>,
  recorded: Recorded,
): TextEmbeddingDependencies {
  return {
    readInput: async () => input,
    embedDocument: async (title, text) => {
      recorded.embedded.push([title, text]);
      return new Float32Array([1, 0]);
    },
    setEmbedding: async (id, _vec, model, stored) => {
      recorded.stored.push({ id, model, input: stored });
      return stored;
    },
  };
}

describe("text embedding enricher", () => {
  const enricher = createTextEmbeddingEnricher(
    dependencies(
      { id: "save-1", title: null, text: "", input: null },
      { embedded: [], stored: [] },
    ),
  );

  it("re-embeds a Save whose text changed under the same model", () => {
    expect(enricher.eligible(save())).toBe(false);
    expect(enricher.eligible(save({ embeddingInput: null }))).toBe(true);
    expect(enricher.eligible(save({ embeddingInput: undefined }))).toBe(true);
    expect(enricher.eligible(save({ embeddingModel: "older-model" }))).toBe(
      true,
    );
  });

  it("embeds the text the main process builds and records its input", async () => {
    const recorded: Recorded = { embedded: [], stored: [] };
    const reading = createTextEmbeddingEnricher(
      dependencies(
        {
          id: "save-1",
          title: "Receipt",
          text: "TOTAL 12.50 — thanks for shopping",
          input: "input-2",
        },
        recorded,
      ),
    );

    const result = await reading.run(save({ embeddingInput: null }));

    expect(recorded.embedded).toEqual([
      ["Receipt", "TOTAL 12.50 — thanks for shopping"],
    ]);
    expect(recorded.stored).toEqual([
      { id: "save-1", model: embedModelVersion(), input: "input-2" },
    ]);
    expect(result).toEqual({
      optimistic: {
        embeddingModel: embedModelVersion(),
        embeddingInput: "input-2",
      },
    });
  });

  it("finishes without a vector when the Save is gone", async () => {
    const recorded: Recorded = { embedded: [], stored: [] };
    const missing = createTextEmbeddingEnricher(
      dependencies(
        { id: "save-1", title: null, text: "", input: null },
        recorded,
      ),
    );

    expect(await missing.run(save())).toBeNull();
    expect(recorded.embedded).toEqual([]);
  });
});
