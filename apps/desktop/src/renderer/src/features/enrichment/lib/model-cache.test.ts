import { describe, expect, it } from "vitest";
import {
  handOverModelFiles,
  isCurrentModelFile,
  pruneModelCaches,
  TRANSFORMERS_CACHE,
} from "./model-cache";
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

describe("handOverModelFiles", () => {
  const model = { id: "onnx-community/embedder", revision: "v1" };
  const folder = `https://huggingface.co/${model.id}/resolve/${model.revision}/`;

  /** Main's side: it wants `sizes` bytes of each file, and has no use for any other file. */
  function setup(
    cached: Record<string, number>,
    sizes: Record<string, number>,
    had: Record<string, number> = {},
    damaged = new Set<string>(),
  ) {
    const entries = new Map(
      Object.entries(cached).map(([url, size]) => [url, new Uint8Array(size)]),
    );
    const received = new Map(Object.entries(had));
    const failed: Array<string> = [];
    const storage = {
      keys: async () => [TRANSFORMERS_CACHE],
      open: async () => ({
        keys: async () => [...entries.keys()].map((url) => new Request(url)),
        match: async ({ url }: Request) => new Response(entries.get(url)),
        delete: async ({ url }: Request) => entries.delete(url),
      }),
    };
    return {
      received,
      failed,
      left: () => [...entries.keys()],
      run: () =>
        handOverModelFiles({
          storage,
          model,
          async receive({ file, offset, bytes }) {
            const size = sizes[file];
            if (size === undefined) return { next: null };
            const at = received.get(file) ?? 0;
            if (offset === at) received.set(file, at + bytes.byteLength);
            const next = received.get(file) ?? 0;
            if (next === size && damaged.delete(file)) {
              received.delete(file);
              throw new Error(`${file} does not match the pinned hash`);
            }
            return { next: next === size ? null : next };
          },
          failed: (file) => failed.push(file),
        }),
    };
  }

  it("goes on where main is, then deletes only this model's copies", async () => {
    const other = "https://huggingface.co/onnx-community/other/resolve/v1/a";
    const { run, received, left, failed } = setup(
      { [`${folder}a.onnx`]: 10, [`${folder}unused.json`]: 5, [other]: 3 },
      { "a.onnx": 10 },
      { "a.onnx": 4 },
    );
    await run();
    expect(received.get("a.onnx")).toBe(10);
    expect(left()).toEqual([other]);
    expect(failed).toEqual([]);
  });

  it("sends the whole file when main had a damaged start of it", async () => {
    const { run, received, left, failed } = setup(
      { [`${folder}a.onnx`]: 10 },
      { "a.onnx": 10 },
      { "a.onnx": 4 },
      new Set(["a.onnx"]),
    );
    await run();
    expect(received.get("a.onnx")).toBe(10);
    expect(left()).toEqual([]);
    expect(failed).toEqual([]);
  });

  it("keeps a copy that is cut short and still hands over the next one", async () => {
    const { run, left, failed } = setup(
      { [`${folder}short.onnx`]: 6, [`${folder}whole.onnx`]: 10 },
      { "short.onnx": 10, "whole.onnx": 10 },
    );
    await run();
    expect(failed).toEqual(["short.onnx"]);
    expect(left()).toEqual([`${folder}short.onnx`]);
  });
});
