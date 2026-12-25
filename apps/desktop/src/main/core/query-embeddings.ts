import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { MediaType, Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  EMBEDDING_TOKEN_MAX_LENGTH,
  embeddingCodeQuery,
  embeddingDocument,
  embeddingFactClaim,
  embeddingSearchQuery,
  mediaEmbeddingVersion,
  normalizedEmbeddingVector,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../shared/on-device-models";
import type { OnDeviceModel } from "../../shared/on-device-models";
import { replaceFile } from "../lib/atomic-file";
import { createIdleResource } from "../lib/idle-resource";
import { resolveMainOut } from "../lib/resolve-preload";
import { sha256Hex } from "../lib/sha256";
import { appDataRoot } from "../paths";
import { openTokenizer } from "./embedding-tokenizer";
import type { CompactTokenizer } from "./embedding-tokenizer";
import { withFileLock } from "./file-lock";
import type { MemoryEmbedder } from "./memory/memory-index";
import { ensureModelFile, modelFileUrl } from "./model-download";
import type { PinnedModelFile } from "./model-download";
import { getPrefs } from "./prefs";

export interface VersionedVector {
  model: string;
  vector: Array<number>;
}

export interface QueryEmbeddings {
  text?: VersionedVector;
  media?: VersionedVector;
}

export const EMBEDDING_QUERY_TASKS = ["search", "code", "fact-check"] as const;
export type EmbeddingQueryTask = (typeof EMBEDDING_QUERY_TASKS)[number];

export function embeddingQueryText(
  task: EmbeddingQueryTask,
  query: string,
): string {
  switch (task) {
    case "code":
      return embeddingCodeQuery(query);
    case "fact-check":
      return embeddingFactClaim(query);
    case "search":
      return embeddingSearchQuery(query);
  }
}

interface EmbeddingTextModel {
  /** The unit vector of a text that already carries its task prompt. */
  embed(text: string): Promise<Array<number>>;
  dispose(): Promise<void>;
}

/** The main process stays resident with the window closed, so the model must not outlive the searches that need it. It opens again in well under a second. */
const EMBEDDING_IDLE_MS = 20_000;

/**
 * Interactive searches answer without dense vectors rather than wait past this
 * budget: a cold cache means a 166 MiB download that takes minutes on a slow
 * connection, while warm loads stay near a second. The lapsed load keeps
 * running, so a later query still gets the model once it lands.
 */
const QUERY_EMBEDDING_BUDGET_MS = 4000;
/** Shorter, because the Library asks again while the model loads, and says "no matches" only after this. */
const RELATED_EMBEDDING_BUDGET_MS = 1500;

const LAPSED = Symbol("lapsed");

/**
 * Resolves null when `pending` outlives `budgetMs`. The promise is not
 * cancelled: a cold model download finishes in the background and warms later
 * queries, so its late rejection must be swallowed here rather than crash as
 * unhandled. The timer is unref'd so a spent budget never holds a short-lived
 * MCP helper open.
 */
export async function raceEmbeddingBudget<T>(
  pending: Promise<T>,
  budgetMs: number,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const lapse = new Promise<typeof LAPSED>((resolve) => {
    timer = setTimeout(() => resolve(LAPSED), budgetMs);
    timer.unref();
  });
  const result = await Promise.race([
    pending.then((value) => ({ value }) as const),
    lapse,
  ]);
  if (timer) clearTimeout(timer);
  if (result !== LAPSED) return result.value;
  pending.catch((cause: unknown) => {
    log.warn(
      "[embedding-gemma] model load failed after the interactive budget lapsed",
      cause,
    );
  });
  return null;
}

/**
 * transformers.js caches downloads beside its own package, which in a packaged
 * build is inside app.asar (read-only, replaced by updates) on every platform,
 * so downloaded models live in user data instead.
 */
export function modelCacheDir(userData: string): string {
  return join(userData, "models");
}

export function modelRevisionCacheDir(
  cacheDir: string,
  model: OnDeviceModel,
): string {
  return join(cacheDir, ...model.id.split("/"), model.revision);
}

export function modelCacheLockPath(
  cacheDir: string,
  model: OnDeviceModel,
): string {
  return join(
    cacheDir,
    `${model.id.replaceAll("/", "-")}-${model.revision}.lock`,
  );
}

const TEMPORARY_MODEL_FILE = /\.tmp\.[^.]+\.[^.]+$/;
const EMBEDDING_MODEL_DTYPE = "q4";
const MODEL_CACHE_LOCK_WAIT_MS = 5 * 60_000;
const MODEL_CACHE_LOCK_HEARTBEAT_MS = 5000;

async function temporaryModelFiles(
  cacheDir: string,
  model: OnDeviceModel,
): Promise<Array<string>> {
  const files: Array<string> = [];
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(
      () => null,
    );
    if (!entries) return;
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isFile() && TEMPORARY_MODEL_FILE.test(entry.name)) {
        files.push(path);
      }
    }
  }
  await visit(modelRevisionCacheDir(cacheDir, model));
  return files;
}

export async function pruneTemporaryModelFiles(
  cacheDir: string,
  model: OnDeviceModel,
): Promise<number> {
  let removed = 0;
  for (const path of await temporaryModelFiles(cacheDir, model)) {
    const removedFile = await rm(path, { force: true })
      .then(() => true)
      .catch(() => false);
    if (removedFile) removed += 1;
  }
  return removed;
}

/** Every file the text model reads, pinned so an interrupted or corrupt cache is detected and repaired instead of failing every load. */
export const EMBEDDING_MODEL_FILES: ReadonlyArray<PinnedModelFile> = [
  {
    file: "config.json",
    size: 5031,
    sha256: "8d011bfe08b5e345bbe0b81e5c6fd02c381920b345b986047bc2a33ce7b90d1d",
  },
  {
    file: "tokenizer.json",
    size: 32_170_510,
    sha256: "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
  },
  {
    file: `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx`,
    size: 490_742,
    sha256: "f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9",
  },
  {
    file: `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx_data`,
    size: 174_028_800,
    sha256: "c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49",
  },
];

/** What compiling the pinned tokenizer.json gives, so a damaged source or result is never used. Changing the layout in `embedding-tokenizer.ts` changes both values. */
export const COMPACT_TOKENIZER: PinnedModelFile = {
  file: "tokenizer.compact.bin",
  size: 7_382_740,
  sha256: "e62bbc2abafa3176ff182049b6ba9fd1230cc394819a8b081a5c9578c3046295",
};

export async function embeddingModelCacheComplete(
  cacheDir: string,
): Promise<boolean> {
  const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
  /** Sizes pin only the warm-path check: a truncated file must not look complete, while hashing 174 MB here would tax every query. */
  const sizes = await Promise.all(
    [...EMBEDDING_MODEL_FILES, COMPACT_TOKENIZER].map(({ file, size }) =>
      stat(join(root, file)).then(
        (info) => info.size === size,
        () => false,
      ),
    ),
  );
  return sizes.every(Boolean);
}

const embeddingText = createIdleResource<EmbeddingTextModel>({
  load: loadEmbeddingTextModel,
  idleMs: EMBEDDING_IDLE_MS,
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
});

/** ONNX Runtime has no build for Intel Macs, so there the model would be downloaded and never open. */
const TEXT_MODEL_RUNS = process.platform !== "darwin" || process.arch !== "x64";

async function loadEmbeddingTextModel(): Promise<EmbeddingTextModel> {
  if (!TEXT_MODEL_RUNS) {
    throw new Error("[embedding-gemma] the model doesn't run on Intel Macs");
  }
  const cacheDir = modelCacheDir(appDataRoot());
  await mkdir(cacheDir, { recursive: true });
  const [complete, temporary] = await Promise.all([
    embeddingModelCacheComplete(cacheDir),
    temporaryModelFiles(cacheDir, EMBEDDING_MODEL),
  ]);
  if (complete && temporary.length === 0) {
    try {
      return await openEmbeddingTextModel(cacheDir);
    } catch (cause) {
      /** A cache that only looks complete fails here; the locked path hashes the files and repairs them. */
      log.warn(
        "[embedding-gemma] cached model failed to load, verifying the cache",
        cause instanceof Error ? cause.message : cause,
      );
    }
  }
  const held = await withFileLock(
    modelCacheLockPath(cacheDir, EMBEDDING_MODEL),
    async () => {
      await pruneTemporaryModelFiles(cacheDir, EMBEDDING_MODEL);
      const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
      for (const spec of EMBEDDING_MODEL_FILES) {
        const resumed = await ensureModelFile(
          modelFileUrl(EMBEDDING_MODEL, spec.file),
          join(root, spec.file),
          spec,
        );
        if (resumed !== null && resumed > 0) {
          log.info("[embedding-gemma] resumed model download", {
            file: spec.file,
            resumedFrom: resumed,
          });
        }
      }
      return openEmbeddingTextModel(cacheDir);
    },
    {
      waitMs: MODEL_CACHE_LOCK_WAIT_MS,
      heartbeatMs: MODEL_CACHE_LOCK_HEARTBEAT_MS,
    },
  );
  if (!held.locked) {
    throw new Error(
      "[embedding-gemma] timed out waiting for another Pond process to load the model",
    );
  }
  return held.value;
}

/** Compiling takes about a second, so a compiler that is still running after this is stuck. */
const COMPILE_TIMEOUT_MS = 45_000;

/**
 * Compiles in a process of its own. Parsing the model's tokenizer.json takes about 300 MB, which
 * neither V8 nor the allocator gives back to the system while the process that did it lives.
 */
async function compileInChild(jsonPath: string): Promise<Uint8Array> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [resolveMainOut("tokenizer-compiler.js"), jsonPath],
    {
      encoding: "buffer",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      maxBuffer: 2 * COMPACT_TOKENIZER.size,
      timeout: COMPILE_TIMEOUT_MS,
      windowsHide: true,
    },
  );
  return stdout;
}

async function openCompactTokenizer(root: string): Promise<CompactTokenizer> {
  const path = join(root, COMPACT_TOKENIZER.file);
  const saved = await readFile(path).catch(() => null);
  if (saved && sha256Hex(saved) === COMPACT_TOKENIZER.sha256) {
    return openTokenizer(saved);
  }
  const compiled = await compileInChild(join(root, "tokenizer.json"));
  if (sha256Hex(compiled) !== COMPACT_TOKENIZER.sha256) {
    throw new Error("[embedding-gemma] the compiled tokenizer is damaged");
  }
  /** The file only spares the next start this work, so a full disk must not fail the search. */
  await replaceFile(path, compiled, "tokenizer").catch((cause: unknown) => {
    log.warn("[embedding-gemma] could not save the compiled tokenizer", cause);
  });
  return openTokenizer(compiled);
}

const SentenceEmbeddingSchema = z.object({
  sentence_embedding: z.object({ data: z.instanceof(Float32Array) }),
});

async function openEmbeddingTextModel(
  cacheDir: string,
): Promise<EmbeddingTextModel> {
  const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
  const tokenizer = await openCompactTokenizer(root);
  const { AutoConfig, AutoModel, Tensor, env } =
    await import("@huggingface/transformers");
  env.allowLocalModels = false;
  env.useCustomCache = true;
  /** The library's own cache starts reading a file as soon as it finds it, which holds all of the weights in memory although ONNX Runtime only needs their path. */
  env.customCache = {
    async match(request: string): Promise<Response | string | undefined> {
      const known = EMBEDDING_MODEL_FILES.find(({ file }) =>
        request.endsWith(`/${file}`),
      );
      if (!known) return undefined;
      const path = join(root, known.file);
      return known.file.endsWith(".json")
        ? new Response(await readFile(path))
        : path;
    },
    put: () => Promise.resolve(),
  };
  const options = { revision: EMBEDDING_MODEL.revision };
  const config = await AutoConfig.from_pretrained(EMBEDDING_MODEL.id, options);
  Object.assign(config, { audio_config: null, vision_config: null });
  const model = await AutoModel.from_pretrained(EMBEDDING_MODEL.id, {
    ...options,
    config,
    device: "cpu",
    dtype: EMBEDDING_MODEL_DTYPE,
  });
  return {
    async embed(text) {
      /** Cutting the end token off with the rest matches how every stored vector was made. */
      const ids = tokenizer.encode(text).slice(0, EMBEDDING_TOKEN_MAX_LENGTH);
      const dims = [1, ids.length];
      const output = SentenceEmbeddingSchema.parse(
        await model({
          input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims),
          attention_mask: new Tensor(
            "int64",
            new BigInt64Array(ids.length).fill(1n),
            dims,
          ),
        }),
      );
      return normalizedEmbeddingVector(output.sentence_embedding.data);
    },
    dispose: async () => {
      await model.dispose();
    },
  };
}

export function cosineSimilarity(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
): number | null {
  if (!left.length || left.length !== right.length) return null;
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftMagnitude += a * a;
    rightMagnitude += b * b;
  }
  if (!leftMagnitude || !rightMagnitude) return null;
  return dot / Math.sqrt(leftMagnitude * rightMagnitude);
}

interface QueryEmbeddingChannels {
  text: boolean;
  media: boolean;
}

export function queryEmbeddingChannels(
  media: Array<MediaType>,
  prefs: Pick<Prefs["ai"], "semanticSearch" | "enableClip">,
): QueryEmbeddingChannels {
  const hasMediaScope =
    !media.length ||
    media.some(
      (type) => type === "image" || type === "audio" || type === "video",
    );
  return {
    text: prefs.semanticSearch === true,
    media: prefs.enableClip === true && hasMediaScope,
  };
}

function queryEmbeddings(
  channels: QueryEmbeddingChannels,
  vector: Array<number>,
): QueryEmbeddings {
  return {
    ...(channels.text && { text: { model: textEmbeddingVersion(), vector } }),
    ...(channels.media && {
      media: { model: mediaEmbeddingVersion(), vector },
    }),
  };
}

export async function encodeQueryEmbeddings(
  query: string,
  media: Array<MediaType>,
  prefs?: Pick<Prefs, "ai">,
  task: EmbeddingQueryTask = "search",
): Promise<QueryEmbeddings> {
  const trimmed = query.trim();
  if (!trimmed) return {};
  const resolvedPrefs = prefs ?? (await getPrefs());
  const channels = queryEmbeddingChannels(media, resolvedPrefs.ai);
  if (!channels.text && !channels.media) return {};

  const vector = await raceEmbeddingBudget(
    embeddingText.use((model) =>
      model.embed(embeddingQueryText(task, trimmed)),
    ),
    QUERY_EMBEDDING_BUDGET_MS,
  );
  if (vector === null) {
    log.warn(
      "[embedding-gemma] query embedding exceeded the interactive budget; answering without dense vectors",
    );
    return {};
  }
  return queryEmbeddings(channels, vector);
}

/**
 * What sets one search apart from any other, as a unit vector.
 *
 * Every search vector leans the same way, and Saves with bland titles lean that way too, so they
 * rank close to whatever was typed. Taking out the shared part leaves distances that mean the
 * same thing from one search to the next, which a cutoff needs.
 */
export function distinctSearchVector(
  search: ReadonlyArray<number>,
  shared: ReadonlyArray<number>,
): Array<number> {
  return normalizedEmbeddingVector(
    search.map((value, index) => value - (shared[index] ?? 0)),
  );
}

/**
 * Resolves null while the model is still loading. The load carries on, and asking again for the
 * same search joins it instead of starting over.
 */
export function createDistinctSearch(
  embed: (texts: ReadonlyArray<string>) => Promise<Array<Array<number>>>,
): (query: string) => Promise<Array<number> | null> {
  /** What every search vector shares, from a search with no words. It only changes with the model. */
  let shared: Array<number> | null = null;
  /** A sync reload repeats the open search, which must not keep the model loaded. */
  let last: { query: string; vector: Promise<Array<number>> } | null = null;

  async function encode(query: string): Promise<Array<number>> {
    const texts = [query, ...(shared ? [] : [""])].map(embeddingSearchQuery);
    const [search, empty] = await embed(texts);
    shared ??= empty ?? null;
    if (!search || !shared) throw new Error("The model returned no vector");
    return distinctSearchVector(search, shared);
  }

  return (query) => {
    if (last?.query !== query) {
      const current = { query, vector: encode(query) };
      last = current;
      current.vector.catch(() => {
        if (last === current) last = null;
      });
    }
    return raceEmbeddingBudget(last.vector, RELATED_EMBEDDING_BUDGET_MS);
  };
}

const distinctSearch = createDistinctSearch(embedTexts);

/**
 * A search measured apart from what all searches share, for each index that is on. Text and media
 * vectors live in the same space, so one search vector fits both.
 */
export async function encodeDistinctSearch(
  query: string,
): Promise<QueryEmbeddings | "loading"> {
  const trimmed = query.trim();
  if (!trimmed) return {};
  const channels = queryEmbeddingChannels([], (await getPrefs()).ai);
  if (!channels.text && !channels.media) return {};
  const vector = await distinctSearch(trimmed);
  if (!vector) return "loading";
  return queryEmbeddings(channels, vector);
}

export function encodeClassificationLabelEmbeddings(
  texts: Array<string>,
): Promise<Array<Array<number>>> {
  return embedTexts(texts);
}

/**
 * Embeds memory files as documents with the on-device text model, when the
 * user turned semantic search on. Memory never leaves the Mac to be embedded.
 */
export async function memoryEmbedder(): Promise<MemoryEmbedder | null> {
  const prefs = await getPrefs();
  if (prefs.ai.semanticSearch !== true) return null;
  return {
    model: textEmbeddingVersion(),
    embed: (documents) =>
      embedTexts(
        documents.map((document) =>
          embeddingDocument(document.title, document.text),
        ),
      ),
  };
}

async function embedTexts(
  texts: ReadonlyArray<string>,
): Promise<Array<Array<number>>> {
  if (texts.length === 0) return [];
  return embeddingText.use(async (model) => {
    const vectors: Array<Array<number>> = [];
    for (const text of texts) vectors.push(await model.embed(text));
    return vectors;
  });
}
