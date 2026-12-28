import { DEFAULT_PREFS } from "@pond/schema";
import { afterEach, describe, expect, it } from "vitest";
import { embedModelVersion } from "@/features/enrichment/lib/embeddings";
import {
  applyAction,
  normalise,
  SavePatchesSchema,
  SyncActionEventSchema,
} from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { wireSave } from "@/shared/test/wire-save";
import { suggestedTagsEnricher } from "./suggested-tags";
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
  stored: Array<{
    id: string;
    model: string;
    input: string;
    content: string | null;
  }>;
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
    setEmbedding: async (id, _vec, model, stored, content) => {
      recorded.stored.push({ id, model, input: stored, content });
      return stored;
    },
  };
}

describe("text embedding enricher", () => {
  const enricher = createTextEmbeddingEnricher(
    dependencies(
      { id: "save-1", title: null, text: "", input: null, content: null },
      { embedded: [], stored: [] },
    ),
  );

  it("stands down on a computer whose main process builds the vectors", async () => {
    const searching = {
      ...DEFAULT_PREFS,
      ai: { ...DEFAULT_PREFS.ai, semanticSearch: true },
    };
    expect(enricher.enabled(searching)).toBe(true);
    expect(enricher.enabled(DEFAULT_PREFS)).toBe(false);

    let asked = false;
    const standing = createTextEmbeddingEnricher({
      ...dependencies(
        { id: "save-1", title: null, text: "", input: null, content: null },
        { embedded: [], stored: [] },
      ),
      loadHost: async () => {
        asked = true;
        return true;
      },
      mainEmbeds: () => asked,
    });
    expect(standing.enabled(searching)).toBe(true);
    await standing.hydrate?.();
    expect(standing.enabled(searching)).toBe(false);
  });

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
          content: "content-2",
        },
        recorded,
      ),
    );

    const result = await reading.run(save({ embeddingInput: null }));

    expect(recorded.embedded).toEqual([
      ["Receipt", "TOTAL 12.50 — thanks for shopping"],
    ]);
    expect(recorded.stored).toEqual([
      /** The whole-text fingerprint goes back too, so the Library can keep the vector. */
      {
        id: "save-1",
        model: embedModelVersion(),
        input: "input-2",
        content: "content-2",
      },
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
        { id: "save-1", title: null, text: "", input: null, content: null },
        recorded,
      ),
    );

    expect(await missing.run(save())).toBeNull();
    expect(recorded.embedded).toEqual([]);
  });
});

function load(): void {
  const [row] = SavePatchesSchema.parse([
    wireSave({
      id: "save-1",
      title: "Receipt",
      embeddingModel: embedModelVersion(),
      embeddingInput: "input-1",
    }),
  ]);
  const loaded = normalise(row);
  if (loaded) pool.upsert(loaded);
}

function patch(data: Partial<Save>): void {
  applyAction(
    SyncActionEventSchema.parse({
      modelName: "save",
      modelId: "save-1",
      action: "U",
      data,
    }),
  );
}

function held(): Save {
  const current = pool.get("save-1");
  if (!current) throw new Error("the pool lost the Save");
  return current;
}

describe("a Save the main process sent with a current embedding", () => {
  const enricher = createTextEmbeddingEnricher(
    dependencies(
      { id: "save-1", title: null, text: "", input: null, content: null },
      { embedded: [], stored: [] },
    ),
  );

  afterEach(() => pool.clear());

  it("is embedded again only once its recorded input is cleared", () => {
    load();
    expect(enricher.eligible(held())).toBe(false);

    patch({ rating: 4 });
    expect(enricher.eligible(held())).toBe(false);

    patch({ ocrText: "TOTAL 12.50", embeddingInput: null });
    expect(held().embeddingModel).toBe(embedModelVersion());
    expect(enricher.eligible(held())).toBe(true);
  });

  it("can have tags suggested without embedding it again first", () => {
    load();
    expect(suggestedTagsEnricher.eligible(held())).toBe(true);
  });
});
