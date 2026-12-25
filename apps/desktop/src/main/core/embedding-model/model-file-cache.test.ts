import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { modelFileCache } from "./model-file-cache";

const HUB = "https://huggingface.co/onnx-community/model/resolve/revision";
let modelDir = "";

beforeEach(async () => {
  modelDir = await mkdtemp(join(tmpdir(), "pond-model-cache-"));
});

afterEach(() => rm(modelDir, { recursive: true, force: true }));

describe("model file cache", () => {
  it("answers with the path of the weights instead of reading them", async () => {
    const cache = modelFileCache(modelDir);

    expect(await cache.match(`${HUB}/onnx/model_q4.onnx_data`)).toBe(
      join(modelDir, "onnx/model_q4.onnx_data"),
    );
    expect(await cache.match(`${HUB}/onnx/model_q4.onnx`)).toBe(
      join(modelDir, "onnx/model_q4.onnx"),
    );
  });

  it("answers with the contents of the config", async () => {
    await writeFile(join(modelDir, "config.json"), `{"model_type":"gemma"}`);

    const found = await modelFileCache(modelDir).match(`${HUB}/config.json`);
    expect(await z.instanceof(Response).parse(found).json()).toEqual({
      model_type: "gemma",
    });
  });

  it("knows nothing about other files", async () => {
    expect(
      await modelFileCache(modelDir).match(`${HUB}/generation_config.json`),
    ).toBeUndefined();
  });
});
