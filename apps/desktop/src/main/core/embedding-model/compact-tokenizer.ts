import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { resolveMainOut } from "../../lib/resolve-preload";
import { COMPACT_TOKENIZER_VERSION, openTokenizer } from "./tokenizer";
import type { CompactTokenizer } from "./tokenizer";

/** Compiling takes about a second, so a compiler that is still running after this is stuck. */
const COMPILE_TIMEOUT_MS = 45_000;

const CompiledSchema = z.instanceof(Uint8Array);

export interface TokenizerFiles {
  compile: (jsonPath: string) => Promise<Uint8Array>;
  save: (path: string, bytes: Uint8Array) => Promise<void>;
}

/**
 * Compiles in a process of its own. Parsing the model's tokenizer.json takes about 300 MB, which
 * neither V8 nor the allocator gives back to the system while the process that did it lives.
 */
function compileInProcess(jsonPath: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = fork(resolveMainOut("tokenizer-compiler.js"), [jsonPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      timeout: COMPILE_TIMEOUT_MS,
    });
    child.once("message", (message) => {
      const compiled = CompiledSchema.safeParse(message);
      if (compiled.success) resolve(compiled.data);
    });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      reject(
        new Error(
          `[embedding-gemma] the tokenizer compiler ended with ${signal ?? code}`,
        ),
      ),
    );
  });
}

/** Written under a temporary name first, so another Pond process never reads half a file. */
export async function saveWhole(
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  const partial = `${path}.tmp.${process.pid}.${randomUUID()}`;
  try {
    await writeFile(partial, bytes);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}

/** Opens the compiled tokenizer beside the model, and compiles it first when it is missing or damaged. */
export async function loadTokenizer(
  modelDir: string,
  { compile, save }: TokenizerFiles = {
    compile: compileInProcess,
    save: saveWhole,
  },
): Promise<CompactTokenizer> {
  const path = join(
    modelDir,
    `tokenizer.compact-${COMPACT_TOKENIZER_VERSION}.bin`,
  );
  const saved = await readFile(path).catch(() => null);
  const ready = saved && openTokenizer(saved);
  if (ready) return ready;

  const compiled = await compile(join(modelDir, "tokenizer.json"));
  const tokenizer = openTokenizer(compiled);
  if (!tokenizer) {
    throw new Error("[embedding-gemma] the compiled tokenizer is damaged");
  }
  /** The file only spares the next start this work, so a full disk must not fail the search. */
  await save(path, compiled).catch((cause: unknown) =>
    process.emitWarning(`Pond could not save the tokenizer: ${String(cause)}`),
  );
  return tokenizer;
}
