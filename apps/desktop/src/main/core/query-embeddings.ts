import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  PreTrainedModel,
  PreTrainedTokenizer,
} from "@huggingface/transformers";
import type { MediaType, Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  embeddingCodeQuery,
  embeddingDocument,
  embeddingFactClaim,
  embeddingSearchQuery,
  mediaEmbeddingVersion,
  normalizedEmbeddingVector,
  textEmbeddingVersion,
  tokenizeEmbeddingTexts,
} from "../../shared/embeddings";
import { EMBEDDING_MODEL } from "../../shared/on-device-models";
import type { OnDeviceModel } from "../../shared/on-device-models";
import { createIdleResource } from "../lib/idle-resource";
import { appDataRoot } from "../paths";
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

interface EmbeddingTextBundle {
  tokenizer: PreTrainedTokenizer;
  model: PreTrainedModel;
  dispose(): Promise<void>;
}

/** The main process stays resident with the window closed, so the model must not outlive the searches that need it. */
const EMBEDDING_IDLE_MS = 60_000;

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

const EMBEDDING_MODEL_CACHE_FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx`,
  `onnx/model_${EMBEDDING_MODEL_DTYPE}.onnx_data`,
] as const;

/** Pinned bytes for the LFS weights, so an interrupted or corrupt cache is detected and repaired instead of failing every load. */
export const EMBEDDING_MODEL_WEIGHTS: ReadonlyArray<PinnedModelFile> = [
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

export async function embeddingModelCacheComplete(
  cacheDir: string,
): Promise<boolean> {
  const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
  const files = await Promise.all(
    EMBEDDING_MODEL_CACHE_FILES.map((file) =>
      stat(join(root, file)).catch(() => null),
    ),
  );
  /** Sizes pin only the warm-path check: a truncated weights file must not look complete, while hashing 174 MB here would tax every query. */
  return files.every((info, index) => {
    if (!info) return false;
    const pinned = EMBEDDING_MODEL_WEIGHTS.find(
      (spec) => spec.file === EMBEDDING_MODEL_CACHE_FILES[index],
    );
    return pinned ? info.size === pinned.size : true;
  });
}

const embeddingText = createIdleResource<EmbeddingTextBundle>({
  load: loadEmbeddingTextBundle,
  idleMs: EMBEDDING_IDLE_MS,
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
});

async function loadEmbeddingTextBundle(): Promise<EmbeddingTextBundle> {
  const cacheDir = modelCacheDir(appDataRoot());
  await mkdir(cacheDir, { recursive: true });
  const [complete, temporary] = await Promise.all([
    embeddingModelCacheComplete(cacheDir),
    temporaryModelFiles(cacheDir, EMBEDDING_MODEL),
  ]);
  if (complete && temporary.length === 0) {
    try {
      return await loadEmbeddingTextBundleUnlocked(cacheDir);
    } catch (cause) {
      /** A cache that only looks complete fails here; the locked path hashes the weights and repairs them. */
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
      for (const spec of EMBEDDING_MODEL_WEIGHTS) {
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
      return loadEmbeddingTextBundleUnlocked(cacheDir);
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

async function loadEmbeddingTextBundleUnlocked(
  cacheDir: string,
): Promise<EmbeddingTextBundle> {
  const transformers = await import("@huggingface/transformers");
  transformers.env.allowLocalModels = false;
  transformers.env.cacheDir = cacheDir;
  const options = { revision: EMBEDDING_MODEL.revision };
  const config = await transformers.AutoConfig.from_pretrained(
    EMBEDDING_MODEL.id,
    options,
  );
  Object.assign(config, { audio_config: null, vision_config: null });
  const [tokenizer, model] = await Promise.all([
    transformers.AutoTokenizer.from_pretrained(EMBEDDING_MODEL.id, options),
    transformers.AutoModel.from_pretrained(EMBEDDING_MODEL.id, {
      ...options,
      config,
      device: "cpu",
      dtype: EMBEDDING_MODEL_DTYPE,
    }),
  ]);
  return {
    tokenizer,
    model,
    dispose: async () => {
      await model.dispose();
    },
  };
}

type TensorData = ArrayLike<number> & {
  slice(start: number, end: number): ArrayLike<number>;
};

const TensorDataSchema = z.custom<TensorData>(
  (value) =>
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) !== "[object DataView]",
);

const SentenceEmbeddingOutputSchema = z.object({
  sentence_embedding: z
    .object({
      dims: z.array(z.number()).optional(),
      data: TensorDataSchema.optional(),
    })
    .optional(),
});

function sentenceVector(output: {
  sentence_embedding?: { data?: ArrayLike<number> };
}): Array<number> {
  const data = output.sentence_embedding?.data;
  if (!data) {
    throw new Error("[embedding-gemma] model returned no sentence embedding");
  }
  return normalizedEmbeddingVector(data);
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

async function embedQuery(
  { model, tokenizer }: EmbeddingTextBundle,
  text: string,
): Promise<Array<number>> {
  const inputs = tokenizeEmbeddingTexts(
    (batch, options) => tokenizer(batch, options),
    [text],
  );
  return sentenceVector(
    SentenceEmbeddingOutputSchema.parse(await model(inputs)),
  );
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
    embeddingText.use((bundle) =>
      embedQuery(bundle, embeddingQueryText(task, trimmed)),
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

const distinctSearch = createDistinctSearch((texts) =>
  embeddingText.use(async (bundle) => {
    const vectors: Array<Array<number>> = [];
    for (const text of texts) vectors.push(await embedQuery(bundle, text));
    return vectors;
  }),
);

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
  return encodeTextBatch(texts);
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
      encodeTextBatch(
        documents.map((document) =>
          embeddingDocument(document.title, document.text),
        ),
      ),
  };
}

async function encodeTextBatch(
  texts: Array<string>,
): Promise<Array<Array<number>>> {
  if (texts.length === 0) {
    return [];
  }
  const output = await embeddingText.use(async ({ model, tokenizer }) => {
    const inputs = tokenizeEmbeddingTexts(
      (batch, options) => tokenizer(batch, options),
      texts,
    );
    return SentenceEmbeddingOutputSchema.parse(await model(inputs));
  });
  const dims = output.sentence_embedding?.dims;
  const data = output.sentence_embedding?.data;
  if (dims?.length !== 2 || dims[0] !== texts.length || !data) {
    throw new Error(
      "[embedding-gemma] model returned invalid batch embeddings",
    );
  }
  const width = dims[1] ?? 0;
  return Array.from({ length: texts.length }, (_, index) =>
    normalizedEmbeddingVector(data.slice(index * width, (index + 1) * width)),
  );
}
