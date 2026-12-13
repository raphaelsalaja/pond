import { mkdir, mkdtemp, open, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EMBEDDING_MODEL } from "../../shared/on-device-models";
import { reciprocalRankFusion } from "../lib/rank-fusion";
import {
  cosineSimilarity,
  embeddingModelCacheComplete,
  embeddingQueryText,
  modelCacheDir,
  modelCacheLockPath,
  modelRevisionCacheDir,
  pruneTemporaryModelFiles,
  queryEmbeddingChannels,
} from "./query-embeddings";
import { EMBEDDING_MODEL_WEIGHTS } from "./query-embeddings";

const dirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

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

  it("requires the pinned weight sizes, not just the files, for a complete cache", async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), "pond-model-cache-"));
    dirs.push(cacheDir);
    const revisionDir = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
    const onnxDir = join(revisionDir, "onnx");
    await mkdir(onnxDir, { recursive: true });
    for (const file of [
      "config.json",
      "tokenizer.json",
      "tokenizer_config.json",
    ]) {
      await writeFile(join(revisionDir, file), "{}");
    }
    for (const spec of EMBEDDING_MODEL_WEIGHTS) {
      await sparseFile(join(revisionDir, spec.file), spec.size);
    }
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
