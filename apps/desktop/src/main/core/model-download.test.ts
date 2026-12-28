import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MediaFetcher } from "../lib/download-transfer";
import {
  ensureModelFile,
  modelFileIntact,
  modelFileUrl,
  partialModelFilePath,
  receiveModelFile,
} from "./model-download";
import type { PinnedModelFile } from "./model-download";

const dirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pond-model-download-"));
  dirs.push(dir);
  return dir;
}

const MODEL = {
  id: "onnx-community/embeddinggemma-2-ONNX",
  revision: "daa72c51243991dfcaf9f9137d2c573d8f7790c0",
} as const;

function payload(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index++) bytes[index] = index % 251;
  return bytes;
}

function pinned(
  bytes: Uint8Array,
  file = "onnx/model_q4.onnx_data",
): PinnedModelFile {
  return {
    file,
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

function response(
  status: number,
  body: Uint8Array | ReadableStream<Uint8Array>,
  headers: Record<string, string> = {},
): Response {
  /** Uint8Array<ArrayBufferLike> needs a copy into a real ArrayBuffer before it is a valid body. */
  const init = ArrayBuffer.isView(body) ? new Uint8Array(body).buffer : body;
  return new Response(init, { status, headers });
}

describe("modelFileUrl", () => {
  it("builds the hub resolve URL for the pinned revision", () => {
    expect(modelFileUrl(MODEL, "onnx/model_q4.onnx_data")).toBe(
      "https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/resolve/daa72c51243991dfcaf9f9137d2c573d8f7790c0/onnx/model_q4.onnx_data",
    );
  });
});

describe("partialModelFilePath", () => {
  it("uses a stable name that is not a transformers.js temporary file", () => {
    const partial = partialModelFilePath("/models/x/model_q4.onnx_data");
    expect(partial).toBe("/models/x/model_q4.onnx_data.partial");
    expect(/\.tmp\.[^.]+\.[^.]+$/.test(partial)).toBe(false);
  });
});

describe("modelFileIntact", () => {
  it("accepts a file with the pinned size and hash, rejects any other", async () => {
    const dir = await tempDir();
    const bytes = payload(1024);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    await writeFile(path, bytes);
    await expect(modelFileIntact(path, spec)).resolves.toBe(true);

    const corrupt = join(dir, "corrupt.bin");
    const damaged = Uint8Array.from(bytes);
    damaged[512] = (damaged[512] ?? 0) ^ 0xff;
    await writeFile(corrupt, damaged);
    await expect(modelFileIntact(corrupt, spec)).resolves.toBe(false);

    const truncated = join(dir, "truncated.bin");
    await writeFile(truncated, bytes.subarray(0, 100));
    await expect(modelFileIntact(truncated, spec)).resolves.toBe(false);

    await expect(modelFileIntact(join(dir, "missing.bin"), spec)).resolves.toBe(
      false,
    );
  });
});

describe("ensureModelFile", () => {
  it("resumes a partial download with a range request", async () => {
    const dir = await tempDir();
    const bytes = payload(32);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    await writeFile(partialModelFilePath(path), bytes.subarray(0, 10));
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetcher: MediaFetcher = async (url, init) => {
      requests.push({ url, init });
      expect(new Headers(init.headers).get("range")).toBe("bytes=10-");
      return response(206, bytes.subarray(10), {
        "content-range": `bytes 10-31/32`,
      });
    };

    await expect(
      ensureModelFile("https://x/model.bin", path, spec, fetcher),
    ).resolves.toBe(10);
    expect(requests).toHaveLength(1);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);
    await expect(stat(partialModelFilePath(path))).rejects.toThrow();
  });

  it("keeps written bytes when the body interrupts, and a second call completes", async () => {
    const dir = await tempDir();
    const bytes = payload(64);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    const cut = 20;
    let sent = false;
    const interrupted = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(bytes.subarray(0, cut));
        } else {
          controller.error(new Error("connection reset"));
        }
      },
    });
    const firstFetcher: MediaFetcher = async () => response(200, interrupted);
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, firstFetcher),
    ).rejects.toThrow();
    expect((await stat(partialModelFilePath(path))).size).toBe(cut);
    await expect(stat(path)).rejects.toThrow();

    const secondFetcher: MediaFetcher = async (_url, init) => {
      const range = new Headers(init.headers).get("range");
      expect(range).toBe(`bytes=${cut}-`);
      return response(206, bytes.subarray(cut), {
        "content-range": `bytes ${cut}-63/64`,
      });
    };
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, secondFetcher),
    ).resolves.toBe(cut);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);
  });

  it("starts over when the server ignores the range request", async () => {
    const dir = await tempDir();
    const bytes = payload(48);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    const garbage = payload(12);
    await writeFile(partialModelFilePath(path), garbage);
    const fetcher: MediaFetcher = async () => response(200, bytes);
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, fetcher),
    ).resolves.toBe(0);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);
  });

  it("rejects and removes the partial when the hash does not match", async () => {
    const dir = await tempDir();
    const bytes = payload(32);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    const wrong = payload(32);
    wrong[0] = (wrong[0] ?? 0) ^ 0xff;
    const fetcher: MediaFetcher = async () => response(200, wrong);
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, fetcher),
    ).rejects.toThrow();
    await expect(stat(path)).rejects.toThrow();
    await expect(stat(partialModelFilePath(path))).rejects.toThrow();
  });

  it("does not fetch when the file is intact, and re-downloads corrupt or truncated files", async () => {
    const dir = await tempDir();
    const bytes = payload(32);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    await writeFile(path, bytes);
    let fetches = 0;
    const countingFetcher: MediaFetcher = async () => {
      fetches += 1;
      return response(200, bytes);
    };
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, countingFetcher),
    ).resolves.toBeNull();
    expect(fetches).toBe(0);

    const damaged = Uint8Array.from(bytes);
    damaged[5] = (damaged[5] ?? 0) ^ 0xff;
    await writeFile(path, damaged);
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, countingFetcher),
    ).resolves.toBe(0);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);

    await writeFile(path, bytes.subarray(0, 8));
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, countingFetcher),
    ).resolves.toBe(0);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);
  });

  it("discards an oversized partial and downloads from zero", async () => {
    const dir = await tempDir();
    const bytes = payload(32);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    await writeFile(partialModelFilePath(path), payload(64));
    const fetcher: MediaFetcher = async (_url, init) => {
      const range = new Headers(init.headers).get("range");
      expect(range).toBeNull();
      return response(200, bytes);
    };
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, fetcher),
    ).resolves.toBe(0);
    expect(Uint8Array.from(await readFile(path))).toEqual(bytes);
  });

  it("rejects and discards the partial when the content-range does not start at the offset", async () => {
    const dir = await tempDir();
    const bytes = payload(32);
    const spec = pinned(bytes);
    const path = join(dir, "model.bin");
    await writeFile(partialModelFilePath(path), bytes.subarray(0, 10));
    const fetcher: MediaFetcher = async () =>
      response(206, bytes.subarray(4), {
        "content-range": "bytes 4-31/32",
      });
    await expect(
      ensureModelFile("https://x/model.bin", path, spec, fetcher),
    ).rejects.toThrow();
    await expect(stat(partialModelFilePath(path))).rejects.toThrow();
    await expect(stat(path)).rejects.toThrow();
  });
});

describe("receiveModelFile", () => {
  const bytes = payload(1000);
  const spec = pinned(bytes);

  it("puts the pieces together and only then gives the file its name", async () => {
    const path = join(await tempDir(), "onnx", "model.bin");
    await expect(
      receiveModelFile(path, spec, 0, new Uint8Array()),
    ).resolves.toBe(0);
    await expect(
      receiveModelFile(path, spec, 0, bytes.subarray(0, 600)),
    ).resolves.toBe(600);
    await expect(stat(path)).rejects.toThrow("ENOENT");
    await expect(
      receiveModelFile(path, spec, 600, bytes.subarray(600)),
    ).resolves.toBeNull();
    await expect(readFile(path)).resolves.toEqual(Buffer.from(bytes));
    await expect(stat(partialModelFilePath(path))).rejects.toThrow("ENOENT");
  });

  it("ignores a piece another window already sent, and says where to go on", async () => {
    const path = join(await tempDir(), "model.bin");
    await receiveModelFile(path, spec, 0, bytes.subarray(0, 600));
    await expect(
      receiveModelFile(path, spec, 0, bytes.subarray(0, 600)),
    ).resolves.toBe(600);
    await expect(
      receiveModelFile(path, spec, 900, bytes.subarray(900)),
    ).resolves.toBe(600);
    await expect(readFile(partialModelFilePath(path))).resolves.toEqual(
      Buffer.from(bytes.subarray(0, 600)),
    );
  });

  it("keeps nothing of a damaged copy, so the download starts clean", async () => {
    const path = join(await tempDir(), "model.bin");
    const damaged = Uint8Array.from(bytes, (value) => value ^ 1);
    await expect(receiveModelFile(path, spec, 0, damaged)).rejects.toThrow(
      "does not match the pinned hash",
    );
    await expect(stat(path)).rejects.toThrow("ENOENT");
    await expect(stat(partialModelFilePath(path))).rejects.toThrow("ENOENT");
  });

  it("lets a download finish what a copy that was cut short began", async () => {
    const path = join(await tempDir(), "model.bin");
    await receiveModelFile(path, spec, 0, bytes.subarray(0, 600));
    const fetcher: MediaFetcher = async (_url, init) => {
      expect(new Headers(init?.headers).get("range")).toBe("bytes=600-");
      return response(206, bytes.subarray(600), {
        "content-range": "bytes 600-999/1000",
      });
    };
    await expect(
      ensureModelFile("https://models.test/model", path, spec, fetcher),
    ).resolves.toBe(600);
    await expect(readFile(path)).resolves.toEqual(Buffer.from(bytes));
  });

  it("needs nothing when the file is already there", async () => {
    const path = join(await tempDir(), "model.bin");
    await writeFile(path, bytes);
    await expect(
      receiveModelFile(path, spec, 0, new Uint8Array()),
    ).resolves.toBeNull();
  });
});
