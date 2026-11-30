import { describe, expect, it } from "vitest";
import { isCurrentModelFile, pruneModelCaches } from "./model-cache";
import type { CurrentModels } from "./model-cache";

const CURRENT: CurrentModels = {
  models: [{ id: "onnx-community/whisper-base", revision: "new" }],
  files: ["https://huggingface.co/org/single/resolve/v2/model.onnx"],
};

/** Cache Storage keyed by URL, with the same open, keys and delete results the browser gives. */
function fakeCacheStorage(contents: Record<string, Array<string>>) {
  const caches = new Map(
    Object.entries(contents).map(([name, urls]) => [name, new Set(urls)]),
  );
  return {
    caches,
    storage: {
      async keys() {
        return [...caches.keys()];
      },
      async open(name: string) {
        const entries = caches.get(name) ?? new Set<string>();
        caches.set(name, entries);
        return {
          async keys() {
            return [...entries].map((url) => new Request(url));
          },
          async delete(request: Request) {
            return entries.delete(request.url);
          },
        };
      },
    },
  };
}

describe("isCurrentModelFile", () => {
  it("keeps the current revision of a model and drops older ones", () => {
    expect(
      isCurrentModelFile(
        "https://huggingface.co/onnx-community/whisper-base/resolve/new/onnx/encoder_model_q8.onnx",
        CURRENT,
      ),
    ).toBe(true);
    expect(
      isCurrentModelFile(
        "https://huggingface.co/onnx-community/whisper-base/resolve/old/onnx/encoder_model_q8.onnx",
        CURRENT,
      ),
    ).toBe(false);
  });

  it("drops a model Pond no longer loads and keeps a pinned single file", () => {
    expect(
      isCurrentModelFile(
        "https://huggingface.co/onnx-community/Florence-2-old/resolve/new/config.json",
        CURRENT,
      ),
    ).toBe(false);
    expect(
      isCurrentModelFile(
        "https://huggingface.co/org/single/resolve/v2/model.onnx",
        CURRENT,
      ),
    ).toBe(true);
  });

  it("keeps files from other hosts, such as runtime binaries", () => {
    expect(
      isCurrentModelFile(
        "https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm",
        CURRENT,
      ),
    ).toBe(true);
  });
});

describe("pruneModelCaches", () => {
  it("deletes stale files from the named caches without creating missing ones", async () => {
    const stale =
      "https://huggingface.co/onnx-community/whisper-base/resolve/old/config.json";
    const current =
      "https://huggingface.co/onnx-community/whisper-base/resolve/new/config.json";
    const other = "https://huggingface.co/other/model/resolve/x/config.json";
    const { storage, caches } = fakeCacheStorage({
      "transformers-cache": [stale, current],
      unrelated: [other],
    });

    const deleted = await pruneModelCaches({
      storage,
      names: ["transformers-cache", "pond-models-v1"],
      current: CURRENT,
    });

    expect(deleted).toBe(1);
    expect([...(caches.get("transformers-cache") ?? [])]).toEqual([current]);
    expect([...(caches.get("unrelated") ?? [])]).toEqual([other]);
    expect(caches.has("pond-models-v1")).toBe(false);
  });
});
