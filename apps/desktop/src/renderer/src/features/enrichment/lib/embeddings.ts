import type { EmbeddingMedia } from "@shared/embedding-contracts";
import {
  embeddingDocument,
  embeddingSearchQuery,
  textEmbeddingVersion,
} from "@shared/embeddings";
import { EMBEDDING_MODEL } from "@shared/on-device-models";
import log from "electron-log/renderer";
import { inferEmbedTexts } from "@/features/enrichment/lib/inference-client";
import { handOverModelFiles } from "@/features/enrichment/lib/model-cache";
import { loadAppInfo } from "@/shared/lib/app-info";

export function embedModelVersion(): string {
  return textEmbeddingVersion();
}

async function connectModelProcess(): Promise<boolean> {
  const { platform, arch } = await loadAppInfo();
  /** It takes the GPU to read pictures fast enough, and only the ONNX Runtime for Apple silicon has been tried on it. */
  if (platform !== "darwin" || arch !== "arm64") return false;
  await handOverModelFiles({
    storage: caches,
    model: EMBEDDING_MODEL,
    receive: (piece) => window.pond.query("embedding.receiveFile", piece),
    failed: (file, cause) => {
      log.warn(`[embedding-gemma] could not reuse ${file}`, cause);
    },
  }).catch((cause: unknown) => {
    log.warn("[embedding-gemma] could not read the browser's files", cause);
  });
  return true;
}

let modelProcess: Promise<boolean> | null = null;

/** Whether the main process runs the model on this computer. Where it doesn't, this window's worker does. */
export function hasModelProcess(): Promise<boolean> {
  if (modelProcess) return modelProcess;
  const asking = connectModelProcess();
  modelProcess = asking;
  asking.catch(() => {
    modelProcess = null;
  });
  return asking;
}

export async function embedMedia(media: EmbeddingMedia): Promise<Float32Array> {
  return (await window.pond.query("embedding.embedMedia", { media })).vector;
}

export async function embedTexts(
  texts: Array<string>,
): Promise<Array<Float32Array>> {
  if (!(await hasModelProcess())) return inferEmbedTexts(texts);
  return (await window.pond.query("embedding.embedTexts", { texts })).vectors;
}

export async function embedDocument(
  title: string | null,
  text: string,
): Promise<Float32Array> {
  const [vector] = await embedTexts([embeddingDocument(title, text)]);
  if (!vector) throw new Error("[embedding-gemma] model returned no vector");
  return vector;
}

export function embedSearchQueries(
  texts: Array<string>,
): Promise<Array<Float32Array>> {
  return embedTexts(texts.map(embeddingSearchQuery));
}
