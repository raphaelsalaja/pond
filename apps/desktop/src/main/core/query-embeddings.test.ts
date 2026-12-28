import { mkdir, mkdtemp, open, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PreTrainedTokenizer } from "@huggingface/transformers";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { embeddingDimensions } from "../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../shared/on-device-models";
import { reciprocalRankFusion } from "../lib/rank-fusion";
import {
  COMPILED_TOKENIZER_FILE,
  EMBEDDING_MODEL_FILES,
  mediaPrompt,
  scaledColours,
} from "./embedding-model/model";
import { compileTokenizer, openTokenizer } from "./embedding-tokenizer";
import {
  cosineSimilarity,
  createDistinctSearch,
  distinctSearchVector,
  embeddingModelCacheComplete,
  embeddingQueryText,
  modelCacheDir,
  modelCacheLockPath,
  modelRevisionCacheDir,
  pruneTemporaryModelFiles,
  queryEmbeddingChannels,
  raceEmbeddingBudget,
} from "./query-embeddings";

const dirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function toward(x: number, y: number): Array<number> {
  return Array.from({ length: embeddingDimensions() }, (_, index) =>
    index === 0 ? x : index === 1 ? y : 0,
  );
}

describe("hybrid retrieval ranking", () => {
  it("uses the explicit retrieval task prefix", () => {
    expect(embeddingQueryText("search", "  ceramic   glaze ")).toBe(
      "task: search result | query: ceramic glaze",
    );
    expect(embeddingQueryText("code", "parse a URL")).toBe(
      "task: code retrieval | query: parse a URL",
    );
    expect(
      embeddingQueryText("fact-check", "The file was edited yesterday"),
    ).toBe("task: fact checking | query: The file was edited yesterday");
  });

  it("scores compatible normalized vectors", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1, 0], [1])).toBeNull();
  });

  it("takes out what all searches share, so a bland Save isn't close to each one", () => {
    const shared = toward(0.8, 0);
    const bland = toward(1, 0);
    const kitchen = toward(0.8, 0.6);
    expect(cosineSimilarity(kitchen, bland)).toBeCloseTo(0.8);
    const distinct = distinctSearchVector(kitchen, shared);
    expect(cosineSimilarity(distinct, bland)).toBeCloseTo(0);
    expect(Math.hypot(...distinct)).toBeCloseTo(1);
  });

  it("uses reciprocal-rank fusion across independent channels", () => {
    const fused = reciprocalRankFusion([
      ["exact", "shared"],
      ["visual", "shared"],
    ]);
    expect(fused[0]?.id).toBe("shared");
    expect(new Set(fused.map((entry) => entry.id))).toEqual(
      new Set(["exact", "shared", "visual"]),
    );
  });

  it("deduplicates repeated IDs within a single rank list", () => {
    const fused = reciprocalRankFusion([["one", "one"]]);
    expect(fused).toHaveLength(1);
  });

  it("selects document-text and media channels independently without loading a model", () => {
    expect(
      queryEmbeddingChannels([], {
        semanticSearch: true,
        enableClip: true,
      }),
    ).toEqual({ text: true, media: true });
    expect(
      queryEmbeddingChannels(["video"], {
        semanticSearch: false,
        enableClip: true,
      }),
    ).toEqual({ text: false, media: true });
    expect(
      queryEmbeddingChannels(["image"], {
        semanticSearch: false,
        enableClip: true,
      }),
    ).toEqual({ text: false, media: true });
    expect(
      queryEmbeddingChannels(["audio"], {
        semanticSearch: true,
        enableClip: false,
      }),
    ).toEqual({ text: true, media: false });
    expect(
      queryEmbeddingChannels(["document"], {
        semanticSearch: false,
        enableClip: true,
      }),
    ).toEqual({ text: false, media: false });
  });
});

describe("modelCacheDir", () => {
  it("keeps downloaded models in user data", () => {
    expect(modelCacheDir("/data")).toBe(join("/data", "models"));
  });
});

async function sparseFile(path: string, size: number): Promise<void> {
  const handle = await open(path, "w");
  try {
    await handle.truncate(size);
  } finally {
    await handle.close();
  }
}

describe("raceEmbeddingBudget", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves the value when the promise finishes inside the budget", async () => {
    const raced = raceEmbeddingBudget(
      new Promise((resolve) => {
        setTimeout(() => resolve([1, 2]), 5);
      }),
      100,
    );
    await vi.advanceTimersByTimeAsync(10);
    await expect(raced).resolves.toEqual([1, 2]);
  });

  it("resolves null past the budget while the promise keeps running", async () => {
    let finished = false;
    const slow = new Promise((resolve) => {
      setTimeout(() => {
        finished = true;
        resolve([1]);
      }, 60);
    });
    const raced = raceEmbeddingBudget(slow, 10);
    await vi.advanceTimersByTimeAsync(15);
    await expect(raced).resolves.toBeNull();
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    await expect(slow).resolves.toEqual([1]);
    expect(finished).toBe(true);
  });

  it("propagates a rejection that lands inside the budget", async () => {
    const raced = raceEmbeddingBudget(
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("load failed")), 5);
      }),
      100,
    );
    const assertion = expect(raced).rejects.toThrow("load failed");
    await vi.advanceTimersByTimeAsync(10);
    await assertion;
  });

  it("swallows a rejection that lands after the budget lapsed", async () => {
    const slow = new Promise((_, reject) => {
      setTimeout(() => reject(new Error("late failure")), 30);
    });
    const raced = raceEmbeddingBudget(slow, 5);
    await vi.advanceTimersByTimeAsync(10);
    await expect(raced).resolves.toBeNull();
    /** The late rejection must not surface as an unhandled rejection, which vitest would report. */
    await vi.advanceTimersByTimeAsync(30);
  });
});

describe("createDistinctSearch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers while the model loads, then joins that load instead of starting another", async () => {
    const loads: Array<ReadonlyArray<string>> = [];
    const search = createDistinctSearch(async (texts) => {
      loads.push(texts);
      await new Promise((resolve) => {
        setTimeout(resolve, 5000);
      });
      return texts.map((_, index) => toward(index === 0 ? 1 : 0, index));
    });
    const first = search("kitchen");
    await vi.advanceTimersByTimeAsync(4000);
    await expect(first).resolves.toBeNull();
    const second = search("kitchen");
    await vi.advanceTimersByTimeAsync(1000);
    await expect(second).resolves.toHaveLength(embeddingDimensions());
    expect(loads).toHaveLength(1);
  });

  it("loads again after a load that failed", async () => {
    let fail = true;
    const search = createDistinctSearch(async (texts) => {
      if (fail) throw new Error("load failed");
      return texts.map((_, index) => toward(index === 0 ? 1 : 0, index));
    });
    await expect(search("kitchen")).rejects.toThrow("load failed");
    fail = false;
    await expect(search("kitchen")).resolves.not.toBeNull();
  });
});

describe("model cache files", () => {
  it("places the revision cache and lock inside the model cache", () => {
    expect(modelRevisionCacheDir("/data/models", EMBEDDING_MODEL)).toBe(
      join(
        "/data/models",
        "onnx-community",
        "embeddinggemma-2-ONNX",
        EMBEDDING_MODEL.revision,
      ),
    );
    expect(modelCacheLockPath("/data/models", EMBEDDING_MODEL)).toBe(
      join(
        "/data/models",
        `onnx-community-embeddinggemma-2-ONNX-${EMBEDDING_MODEL.revision}.lock`,
      ),
    );
  });

  it("requires the pinned sizes and the compiled tokenizer for a complete cache", async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), "pond-model-cache-"));
    dirs.push(cacheDir);
    const revisionDir = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
    const onnxDir = join(revisionDir, "onnx");
    await mkdir(onnxDir, { recursive: true });
    for (const spec of EMBEDDING_MODEL_FILES) {
      await sparseFile(join(revisionDir, spec.file), spec.size);
    }
    await expect(embeddingModelCacheComplete(cacheDir)).resolves.toBe(false);
    await writeFile(join(revisionDir, COMPILED_TOKENIZER_FILE), "");
    await expect(embeddingModelCacheComplete(cacheDir)).resolves.toBe(true);

    /** A truncated weights file must not pass as complete: loading it fails the same way every time. */
    await sparseFile(join(revisionDir, "onnx/model_q4.onnx_data"), 87_014_400);
    await expect(embeddingModelCacheComplete(cacheDir)).resolves.toBe(false);

    await sparseFile(join(revisionDir, "onnx/model_q4.onnx"), 100);
    await expect(embeddingModelCacheComplete(cacheDir)).resolves.toBe(false);
  });

  it("removes interrupted download files without touching completed files", async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), "pond-model-cache-"));
    dirs.push(cacheDir);
    const revisionDir = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
    const onnxDir = join(revisionDir, "onnx");
    await mkdir(onnxDir, { recursive: true });
    await writeFile(join(onnxDir, "model_q4.onnx_data"), "complete");
    await writeFile(join(onnxDir, "model_q4.onnx"), "complete");
    await writeFile(
      join(onnxDir, "model_q4.onnx_data.tmp.123.abc"),
      "interrupted",
    );
    await writeFile(join(revisionDir, "tokenizer.json"), "complete");
    await writeFile(
      join(revisionDir, "tokenizer.json.tmp.123.abc"),
      "interrupted",
    );

    await expect(
      pruneTemporaryModelFiles(cacheDir, EMBEDDING_MODEL),
    ).resolves.toBe(2);

    expect((await readdir(onnxDir)).sort()).toEqual([
      "model_q4.onnx",
      "model_q4.onnx_data",
    ]);
    expect((await readdir(revisionDir)).sort()).toEqual([
      "onnx",
      "tokenizer.json",
    ]);
  });
});

const special = (id: string) => ({ SpecialToken: { id, type_id: 0 } });

describe("embedding tokenizer", () => {
  it.each(["", "not a database"])(
    "closes a damaged file (%j), so it can be deleted and made again",
    async (content) => {
      const dir = await mkdtemp(join(tmpdir(), "pond-tokenizer-"));
      dirs.push(dir);
      const file = join(dir, COMPILED_TOKENIZER_FILE);
      await writeFile(file, content);
      const close = vi.spyOn(Database.prototype, "close");
      expect(() => openTokenizer(file)).toThrow();
      expect(close).toHaveBeenCalledOnce();
      close.mockRestore();
      await rm(file);
    },
  );

  it("gives the same tokens as the library's tokenizer", () => {
    const added = ["<bos>", "<eos>", "<|image>", "<|image|>", "<image|>"];
    const letters = ["a", "b", "c", "▁", "é", "漢", "👩", "\n"];
    /** Overlapping merges, so the order they run in decides the pieces. */
    const merges = [
      ["a", "b"],
      ["b", "c"],
      ["▁", "a"],
      ["ab", "c"],
      ["a", "bc"],
      ["▁a", "b"],
      ["c", "c"],
      ["abc", "abc"],
      ["▁", "▁"],
      ["é", "漢"],
      ["cc", "c"],
      ["👩", "a"],
    ];
    const bytes = Array.from(
      { length: 256 },
      (_, byte) => `<0x${byte.toString(16).toUpperCase().padStart(2, "0")}>`,
    );
    const tokens = new Set([
      ...added,
      ...bytes,
      ...letters,
      ...merges.map((pair) => pair.join("")),
    ]);
    /** The same shape as the model's tokenizer.json, with a vocabulary small enough to read. */
    const json = {
      added_tokens: added.map((content, id) => ({
        id,
        content,
        single_word: false,
        lstrip: false,
        rstrip: false,
        normalized: false,
        special: true,
      })),
      normalizer: { type: "Replace", pattern: { String: " " }, content: "▁" },
      pre_tokenizer: {
        type: "Split",
        pattern: { String: " " },
        behavior: "MergedWithPrevious",
        invert: false,
      },
      post_processor: {
        type: "TemplateProcessing",
        single: [
          special("<bos>"),
          { Sequence: { id: "A", type_id: 0 } },
          special("<eos>"),
        ],
        pair: [],
        special_tokens: {
          "<bos>": { id: "<bos>", ids: [0], tokens: ["<bos>"] },
          "<eos>": { id: "<eos>", ids: [1], tokens: ["<eos>"] },
        },
      },
      decoder: { type: "Fuse" },
      model: {
        type: "BPE",
        unk_token: null,
        fuse_unk: true,
        byte_fallback: true,
        vocab: Object.fromEntries([...tokens].map((token, id) => [token, id])),
        merges,
      },
    };
    const library = new PreTrainedTokenizer(json, {
      tokenizer_class: "GemmaTokenizer",
    });
    const tokenizer = openTokenizer(
      compileTokenizer(Buffer.from(JSON.stringify(json))),
    );

    const pieces = [
      ...letters,
      ...added,
      " ",
      "  ",
      "z",
      "ß",
      "🦆",
      "\u0301",
      "\ud83e",
      "\u0000",
    ];
    let state = 7;
    const next = (limit: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return (state >>> 8) % limit;
    };
    const texts = Array.from({ length: 3000 }, () =>
      Array.from({ length: next(24) }, () => pieces[next(pieces.length)]).join(
        "",
      ),
    );
    for (const text of ["", " ", "abcabc", "a  bcc", ...texts]) {
      expect(tokenizer.encode(text), JSON.stringify(text)).toEqual(
        library.encode(text),
      );
    }
  });
});

describe("mediaPrompt", () => {
  it("gives each frame its own block with an even share of the pieces", () => {
    expect(mediaPrompt("video", 4, 2)).toBe(
      "<|image><|video|><|video|><image|>".repeat(2),
    );
    expect(mediaPrompt("audio", 1, 1)).toBe("<|audio><|audio|><audio|>");
  });

  it("refuses pieces that don't fill the blocks, which would shift every frame", () => {
    expect(() => mediaPrompt("video", 5, 2)).toThrow("do not fill");
    expect(() => mediaPrompt("image", 0, 1)).toThrow("do not fill");
  });
});

describe("scaledColours", () => {
  it("matches the model's own preprocessing for every colour, frame after frame", () => {
    const pixels = Uint8Array.from({ length: 256 }, (_, value) => value);
    const own = Float32Array.from(pixels).map((value) => value * (1 / 255));
    const frame = { pixels, positions: new BigInt64Array() };
    expect(scaledColours([frame, frame])).toEqual(
      Float32Array.from([...own, ...own]),
    );
  });
});
