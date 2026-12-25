import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTokenizer, saveWhole } from "./compact-tokenizer";
import { compileTokenizer } from "./tokenizer";
import { tokenizerJson } from "./tokenizer.fixtures";

const COMPILED = "tokenizer.compact-1.bin";
let modelDir = "";

beforeEach(async () => {
  modelDir = await mkdtemp(join(tmpdir(), "pond-tokenizer-"));
  await writeFile(
    join(modelDir, "tokenizer.json"),
    JSON.stringify(tokenizerJson()),
  );
});

afterEach(() => rm(modelDir, { recursive: true, force: true }));

function harness(save = saveWhole) {
  let compiles = 0;
  return {
    compiles: () => compiles,
    load: () =>
      loadTokenizer(modelDir, {
        compile: async (path) => {
          compiles += 1;
          return compileTokenizer(await readFile(path, "utf8"));
        },
        save,
      }),
  };
}

describe("compact tokenizer file", () => {
  it("is compiled once and read after that", async () => {
    const { compiles, load } = harness();
    const first = await load();
    const second = await load();

    expect(second.encode("a b")).toEqual(first.encode("a b"));
    expect(compiles()).toBe(1);
  });

  it("is compiled again after it was cut short", async () => {
    const { compiles, load } = harness();
    const whole = await load();
    await truncate(join(modelDir, COMPILED), 100);

    expect((await load()).encode("a b")).toEqual(whole.encode("a b"));
    await load();
    expect(compiles()).toBe(2);
  });

  it("still opens when the disk is full", async () => {
    const { load } = harness(async () => {
      throw new Error("ENOSPC: no space left on device");
    });

    expect((await load()).encode("a")).toHaveLength(3);
  });

  it("is left whole by processes that compile at the same time", async () => {
    const { load } = harness();
    await Promise.all([load(), load(), load()]);

    const { compiles, load: loadLater } = harness();
    await loadLater();
    expect(compiles()).toBe(0);
    expect((await readdir(modelDir)).sort()).toEqual([
      COMPILED,
      "tokenizer.json",
    ]);
  });
});
