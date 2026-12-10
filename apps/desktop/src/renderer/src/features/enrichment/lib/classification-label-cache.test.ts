import { embeddingClassificationLabel } from "@shared/embeddings";
import { describe, expect, it } from "vitest";
import { createClassificationLabelCache } from "./classification-label-cache";

function vectorRows(texts: Array<string>): Array<Float32Array> {
  return texts.map((_, index) => Float32Array.from([index]));
}

describe("classification label cache", () => {
  it("reuses one embedding batch for repeated equivalent labels", async () => {
    const batches: Array<Array<string>> = [];
    const cache = createClassificationLabelCache(async (texts) => {
      batches.push([...texts]);
      return vectorRows(texts);
    });

    const first = await cache.embed([
      "minimalist",
      "  brutalist\nphotography ",
    ]);
    const second = await cache.embed(["minimalist", "brutalist photography"]);

    expect(second).toBe(first);
    expect(batches).toEqual([
      [
        embeddingClassificationLabel("minimalist"),
        embeddingClassificationLabel("brutalist photography"),
      ],
    ]);
  });

  it("shares concurrent requests for the same labels", async () => {
    const batches: Array<Array<string>> = [];
    const { promise, resolve } = Promise.withResolvers<Array<Float32Array>>();
    const cache = createClassificationLabelCache(async (texts) => {
      batches.push([...texts]);
      return promise;
    });

    const first = cache.embed(["minimalist"]);
    const second = cache.embed(["minimalist"]);
    resolve(vectorRows(["minimalist"]));

    expect(await second).toBe(await first);
    expect(batches).toHaveLength(1);
  });

  it("retries after an embedding failure", async () => {
    let attempts = 0;
    const cache = createClassificationLabelCache(async (texts) => {
      attempts += 1;
      if (attempts === 1) throw new Error("embedding failed");
      return vectorRows(texts);
    });

    await expect(cache.embed(["minimalist"])).rejects.toThrow(
      "embedding failed",
    );
    await expect(cache.embed(["minimalist"])).resolves.toHaveLength(1);
    expect(attempts).toBe(2);
  });

  it("embeds again after the cache is cleared", async () => {
    let attempts = 0;
    const cache = createClassificationLabelCache(async (texts) => {
      attempts += 1;
      return vectorRows(texts);
    });

    await cache.embed(["minimalist"]);
    cache.clear();
    await cache.embed(["minimalist"]);

    expect(attempts).toBe(2);
  });
});
