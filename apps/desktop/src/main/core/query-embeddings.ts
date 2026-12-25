import { mkdir } from "node:fs/promises";
import type { MediaType, Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";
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
import { createIdleResource } from "../lib/idle-resource";
import { appDataRoot } from "../paths";
import type { EmbeddingEngine } from "./embedding-model/engine";
import { EMBEDDING_MODEL_FILES } from "./embedding-model/files";
import type { MemoryEmbedder } from "./memory/memory-index";
import {
  ensureModelFiles,
  modelCacheDir,
  modelFilesComplete,
  modelRevisionCacheDir,
  pruneTemporaryModelFiles,
  temporaryModelFiles,
  withModelCacheLock,
} from "./model-files";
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

/** The model opens again in well under a second, so it is kept only while searches follow each other. */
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

const embeddingEngine = createIdleResource<EmbeddingEngine>({
  load: loadEmbeddingEngine,
  idleMs: EMBEDDING_IDLE_MS,
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
});

/** ONNX Runtime has no build for Intel Macs, so there the model would be downloaded and never open. */
const TEXT_MODEL_RUNS = process.platform !== "darwin" || process.arch !== "x64";

async function loadEmbeddingEngine(): Promise<EmbeddingEngine> {
  if (!TEXT_MODEL_RUNS) {
    throw new Error("[embedding-gemma] the model doesn't run on Intel Macs");
  }
  const cacheDir = modelCacheDir(appDataRoot());
  await mkdir(cacheDir, { recursive: true });
  const [complete, temporary] = await Promise.all([
    modelFilesComplete(cacheDir, EMBEDDING_MODEL, EMBEDDING_MODEL_FILES),
    temporaryModelFiles(cacheDir, EMBEDDING_MODEL),
  ]);
  if (complete && temporary.length === 0) {
    try {
      return await openEmbeddingModel(cacheDir);
    } catch (cause) {
      /** A cache that only looks complete fails here; the locked path hashes the weights and repairs them. */
      log.warn(
        "[embedding-gemma] cached model failed to load, verifying the cache",
        cause instanceof Error ? cause.message : cause,
      );
    }
  }
  return withModelCacheLock(cacheDir, EMBEDDING_MODEL, async () => {
    await pruneTemporaryModelFiles(cacheDir, EMBEDDING_MODEL);
    await ensureModelFiles(cacheDir, EMBEDDING_MODEL, EMBEDDING_MODEL_FILES);
    return openEmbeddingModel(cacheDir);
  });
}

/** Pond's MCP server runs in plain Node, which has no utility process, so it holds the model itself. */
async function openEmbeddingModel(cacheDir: string): Promise<EmbeddingEngine> {
  const files = {
    cacheDir,
    modelDir: modelRevisionCacheDir(cacheDir, EMBEDDING_MODEL),
  };
  if (process.type === "browser") {
    const { openEmbeddingProcess } = await import("./embedding-model/host");
    return openEmbeddingProcess(files);
  }
  const { openEmbeddingEngine } = await import("./embedding-model/engine");
  return openEmbeddingEngine(files);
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
    embeddingEngine.use((engine) =>
      engine.embed(embeddingQueryText(task, trimmed)),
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
  return embeddingEngine.use(async (engine) => {
    const vectors: Array<Array<number>> = [];
    for (const text of texts) vectors.push(await engine.embed(text));
    return vectors;
  });
}
