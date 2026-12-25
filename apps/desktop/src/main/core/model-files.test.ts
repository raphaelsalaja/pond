import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EMBEDDING_MODEL } from "../../shared/on-device-models";
import {
  modelCacheDir,
  modelCacheLockPath,
  modelFilesComplete,
  modelRevisionCacheDir,
  pruneTemporaryModelFiles,
} from "./model-files";

const dirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pond-model-cache-"));
  dirs.push(dir);
  return dir;
}

describe("model cache files", () => {
  it("keeps downloaded models in user data", () => {
    expect(modelCacheDir("/data")).toBe(join("/data", "models"));
  });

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

  it("counts files of another size as missing", async () => {
    const cacheDir = await temporaryDir();
    const files = [
      { file: "config.json", size: 2, sha256: "" },
      { file: "onnx/weights", size: 6, sha256: "" },
    ];
    const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
    await mkdir(join(root, "onnx"), { recursive: true });
    const complete = () => modelFilesComplete(cacheDir, EMBEDDING_MODEL, files);

    await writeFile(join(root, "config.json"), "{}");
    await expect(complete()).resolves.toBe(false);
    await writeFile(join(root, "onnx/weights"), "cut");
    await expect(complete()).resolves.toBe(false);
    await writeFile(join(root, "onnx/weights"), "whole!");
    await expect(complete()).resolves.toBe(true);
  });

  it("removes interrupted download files without touching completed files", async () => {
    const cacheDir = await temporaryDir();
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
