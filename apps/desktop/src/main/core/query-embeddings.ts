import { existsSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { MediaType, Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";
import type {
  EmbeddingFilePiece,
  EmbeddingMedia,
} from "../../shared/embedding-contracts";
import {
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
import { mainEmbedsSaveText } from "../../shared/text-embedding-host";
import { createIdleResource } from "../lib/idle-resource";
import { createMemoCache } from "../lib/memo-cache";
import { appDataRoot } from "../paths";
import { openTextModel } from "./embedding-model/host";
import {
  ALL_EMBEDDING_FILES,
  COMPILED_TOKENIZER_FILE,
  EMBEDDING_ENCODER_FILES,
  EMBEDDING_MODEL_FILES,
  mediaEncoder,
} from "./embedding-model/model";
import type { EmbeddingEncoder, EmbeddingModel } from "./embedding-model/model";
import { withFileLock } from "./file-lock";
import type { MemoryEmbedder } from "./memory/memory-index";
import {
  ensureModelFile,
  modelFileUrl,
  receiveModelFile,
} from "./model-download";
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

export async function embeddingModelCacheComplete(
  cacheDir: string,
): Promise<boolean> {
  const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
  /** Sizes pin only the warm-path check: a truncated file must not look complete, while hashing 174 MB here would tax every query. */
  const sizes = await Promise.all(
    EMBEDDING_MODEL_FILES.map(({ file, size }) =>
      stat(join(root, file)).then(
        (info) => info.size === size,
        () => false,
      ),
    ),
  );
  return (
    sizes.every(Boolean) && existsSync(join(root, COMPILED_TOKENIZER_FILE))
  );
}

const embeddingModel = createIdleResource<EmbeddingModel>({
  load: loadEmbeddingModel,
  idleMs: EMBEDDING_IDLE_MS,
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
});

/** ONNX Runtime has no build for Intel Macs, so there the model would be downloaded and never open. */
const TEXT_MODEL_RUNS = mainEmbedsSaveText(process.platform, process.arch);

async function loadEmbeddingModel(): Promise<EmbeddingModel> {
  if (!TEXT_MODEL_RUNS) {
    throw new Error("[embedding-gemma] the model doesn't run on Intel Macs");
  }
  const cacheDir = modelCacheDir(appDataRoot());
  const root = modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL);
  const tokenizerPath = join(root, COMPILED_TOKENIZER_FILE);
  await mkdir(cacheDir, { recursive: true });
  const [complete, temporary] = await Promise.all([
    embeddingModelCacheComplete(cacheDir),
    temporaryModelFiles(cacheDir, EMBEDDING_MODEL),
  ]);
  if (complete && temporary.length === 0) {
    try {
      return await openTextModel(root);
    } catch (cause) {
      /** A cache that only looks complete fails here; the locked path hashes the files and repairs them. */
      log.warn(
        "[embedding-gemma] cached model failed to load, verifying the cache",
        cause instanceof Error ? cause.message : cause,
      );
      await rm(tokenizerPath, { force: true }).catch((cause: unknown) => {
        /** Another Pond process may have it open on Windows. That must not stop the repair of the other files. */
        log.warn("[embedding-gemma] could not delete the tokenizer", cause);
      });
    }
  }
  return withEmbeddingFilesLock(async (root) => {
    await pruneTemporaryModelFiles(cacheDir, EMBEDDING_MODEL);
    await ensureEmbeddingFiles(root, EMBEDDING_MODEL_FILES);
    return openTextModel(root);
  });
}

async function ensureEmbeddingFiles(
  root: string,
  files: ReadonlyArray<PinnedModelFile>,
): Promise<void> {
  for (const spec of files) {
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
}

async function withEmbeddingFilesLock<T>(
  run: (root: string) => Promise<T>,
): Promise<T> {
  const cacheDir = modelCacheDir(appDataRoot());
  await mkdir(cacheDir, { recursive: true });
  const held = await withFileLock(
    modelCacheLockPath(cacheDir, EMBEDDING_MODEL),
    () => run(modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL)),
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

/**
 * Takes a piece of a model file a window downloaded before this process ran the model. Resolves to
 * where the next piece goes, or null once the window can delete its copy: this one is verified, or
 * no longer needed.
 */
export function receiveEmbeddingFile({
  file,
  offset,
  bytes,
}: EmbeddingFilePiece): Promise<number | null> {
  const spec = ALL_EMBEDDING_FILES.find((known) => known.file === file);
  if (!spec) return Promise.resolve(null);
  return withEmbeddingFilesLock((root) =>
    receiveModelFile(join(root, file), spec, offset, bytes),
  );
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
    embeddingModel.use((model) =>
      model.embed({
        kind: "text",
        text: embeddingQueryText(task, trimmed),
      }),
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

/** Save text as the index stores it, for the worker that prepares Saves without a window. */
export function encodeSaveDocuments(
  documents: ReadonlyArray<{ title: string | null; text: string }>,
): Promise<Array<Array<number>>> {
  return embedTexts(
    documents.map((document) =>
      embeddingDocument(document.title, document.text),
    ),
  );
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

/** The files each encoder needs, checked once in a session because hashing them takes a moment. */
const encoderFiles = {
  vision: createMemoCache(() => ensureEncoderFiles("vision")),
  audio: createMemoCache(() => ensureEncoderFiles("audio")),
};

function ensureEncoderFiles(encoder: EmbeddingEncoder): Promise<void> {
  return withEmbeddingFilesLock((root) =>
    ensureEmbeddingFiles(root, EMBEDDING_ENCODER_FILES[encoder]),
  );
}

export async function embedMediaForIndex(
  media: EmbeddingMedia,
): Promise<Array<number>> {
  const files = encoderFiles[mediaEncoder(media)];
  await files.get();
  try {
    return await embeddingModel.use((model) => model.embed(media));
  } catch (cause) {
    /** A file damaged since the last check fails every time, so the next Save checks and repairs them. */
    files.invalidate();
    throw cause;
  }
}

export async function embedTexts(
  texts: ReadonlyArray<string>,
): Promise<Array<Array<number>>> {
  if (texts.length === 0) return [];
  return embeddingModel.use(async (model) => {
    const vectors: Array<Array<number>> = [];
    for (const text of texts) {
      vectors.push(await model.embed({ kind: "text", text }));
    }
    return vectors;
  });
}
