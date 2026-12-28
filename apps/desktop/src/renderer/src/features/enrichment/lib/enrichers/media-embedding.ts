import type { RawImage } from "@huggingface/transformers";
import { MAX_EMBEDDING_AUDIO_SAMPLES } from "@shared/embedding-contracts";
import {
  mediaEmbeddingVersion,
  normalizedEmbeddingVector,
} from "@shared/embeddings";
import { classifyLibraryFile } from "@shared/file-format";
import { isVideoFile } from "@shared/media-index";
import { setMediaEmbedding } from "@/features/enrichment/state/media-embedding-store";
import {
  buildPondUrl,
  deriveTypeKind,
  pickPrimaryFile,
} from "@/features/saves/media";
import type { Save, SaveFile } from "@/features/saves/types";
import {
  mediaAudioEmbedding,
  mediaImageEmbedding,
  mediaVideoEmbedding,
  vectorAesthetic,
} from "../clip";
import { fetchPicture, representativeImageUrl } from "../image";
import type { VideoEmbeddingFrame } from "../inference-client";
import type { Enricher } from "../types";
import { decodeMono16k } from "../whisper";
import type { DecodeMono16kOptions } from "../whisper";
import { aestheticEnricher } from "./aesthetic";

export const MEDIA_EMBEDDING_AUDIO_OPTIONS = {
  maxSamples: MAX_EMBEDDING_AUDIO_SAMPLES,
} as const satisfies DecodeMono16kOptions;

export const MEDIA_EMBEDDING_VIDEO_OPTIONS = {
  fps: 1,
  maxFrames: 32,
  maxDurationSeconds: 32,
} as const;

interface SampledVideo {
  frames: Array<VideoEmbeddingFrame>;
  duration: number;
}

interface VideoSampleOptions {
  fps: 1;
  maxFrames: 32;
  maxDurationSeconds: 32;
}

export interface MediaEmbeddingDependencies {
  loadImage(url: string): Promise<RawImage>;
  decodeAudio(
    url: string,
    options: DecodeMono16kOptions,
  ): Promise<Float32Array>;
  sampleVideo(
    url: string,
    options: VideoSampleOptions,
  ): Promise<SampledVideo | null>;
  embedImage(image: RawImage): Promise<Float32Array>;
  embedAudio(audio: Float32Array): Promise<Float32Array>;
  embedVideoFrames(
    frames: Array<VideoEmbeddingFrame>,
    duration: number,
  ): Promise<Float32Array>;
  /** The style labels closest to a picture's vector. */
  labelPicture(vector: Float32Array): Promise<Array<string>>;
  persist(id: string, vector: Float32Array, model: string): Promise<void>;
}

type EmbeddableMedia = "image" | "audio" | "video";

function mediaKind(save: Save): EmbeddableMedia | null {
  if (
    save.mediaType === "image" ||
    save.mediaType === "audio" ||
    save.mediaType === "video"
  ) {
    return save.mediaType;
  }
  const derived = deriveTypeKind(pickPrimaryFile(save), save);
  return derived === "image" || derived === "audio" || derived === "video"
    ? derived
    : null;
}

/** The primary file can be a picture: the post's rendered card, or a cover while the video isn't downloaded. */
function videoFile(save: Save): SaveFile | null {
  return (
    save.files.find(
      (file) =>
        isVideoFile(file) ||
        classifyLibraryFile(file.path, file.mimeType).mediaType === "video",
    ) ?? null
  );
}

function mediaUrl(save: Save, kind: EmbeddableMedia): string | null {
  if (kind === "image") return representativeImageUrl(save);
  const file = kind === "video" ? videoFile(save) : pickPrimaryFile(save);
  return file ? buildPondUrl(save.id, file) : null;
}

function normalize(vector: Float32Array): Float32Array {
  return Float32Array.from(normalizedEmbeddingVector(vector));
}

function normalizedMean(left: Float32Array, right: Float32Array): Float32Array {
  if (left.length !== right.length) {
    throw new Error("media embeddings must have matching dimensions");
  }
  const mean = Float32Array.from(
    left,
    (value, index) => value + (right[index] ?? 0),
  );
  return normalize(mean);
}

async function decodePicture(blob: Blob): Promise<RawImage> {
  return (await import("../picture-pixels")).decodePicture(blob);
}

function isSampledDuration(value: unknown): value is number {
  return typeof value === "number";
}

async function sampleVideo(
  url: string,
  options: VideoSampleOptions,
): Promise<SampledVideo | null> {
  const result = await window.pond.query("video.sampleFrames", {
    src: url,
    maxFrames: options.maxFrames,
    strategy: "embedding",
  });
  if (
    !result.ok ||
    !isSampledDuration(result.duration) ||
    result.frames.length === 0
  ) {
    return null;
  }
  /** One frame at a time, so encoded blobs and their decoded copies don't pile up together. */
  const decoded: Array<VideoEmbeddingFrame> = [];
  for (const frame of result.frames) {
    decoded.push({
      image: await decodePicture(
        new Blob([Uint8Array.from(frame.bytes).buffer], {
          type: frame.mimeType,
        }),
      ),
      timestamp: frame.timestamp,
    });
  }
  return {
    frames: decoded,
    duration: Math.min(result.duration, options.maxDurationSeconds),
  };
}

const defaultDependencies: MediaEmbeddingDependencies = {
  loadImage: async (url) => decodePicture(await fetchPicture(url)),
  decodeAudio: decodeMono16k,
  sampleVideo,
  embedImage: mediaImageEmbedding,
  embedAudio: mediaAudioEmbedding,
  embedVideoFrames: mediaVideoEmbedding,
  labelPicture: vectorAesthetic,
  persist: setMediaEmbedding,
};

/** Kept apart from the audio step so the decoded frames can be collected before audio decoding allocates its own buffers. */
async function embedVideoFrames(
  dependencies: MediaEmbeddingDependencies,
  url: string,
): Promise<Float32Array | null> {
  const sampled = await dependencies.sampleVideo(
    url,
    MEDIA_EMBEDDING_VIDEO_OPTIONS,
  );
  if (!sampled) return null;
  return normalize(
    await dependencies.embedVideoFrames(sampled.frames, sampled.duration),
  );
}

export function createMediaEmbeddingEnricher(
  dependencies: MediaEmbeddingDependencies,
): Enricher {
  return {
    id: "clip",
    enabled: (prefs) => prefs?.ai?.enableClip === true,
    eligible(save: Save) {
      if (save.status !== "complete" || save.deletedAt !== null) {
        return false;
      }
      const kind = mediaKind(save);
      if (!kind) {
        return false;
      }
      /** A poster can't stand in for the video: it would keep the Save from being read again once the video arrives. */
      if (kind === "video" && !videoFile(save)) {
        return false;
      }
      return save.clipModel !== mediaEmbeddingVersion();
    },
    async run(save: Save, prefs) {
      const kind = mediaKind(save);
      if (!kind) return null;
      const url = mediaUrl(save, kind);
      if (!url) return null;

      let vector: Float32Array;
      if (kind === "image") {
        vector = await dependencies.embedImage(
          await dependencies.loadImage(url),
        );
      } else if (kind === "audio") {
        const audio = await dependencies.decodeAudio(
          url,
          MEDIA_EMBEDDING_AUDIO_OPTIONS,
        );
        vector = await dependencies.embedAudio(audio);
      } else {
        const frameVector = await embedVideoFrames(dependencies, url);
        if (!frameVector) return null;
        let audio: Float32Array | null = null;
        try {
          audio = await dependencies.decodeAudio(
            url,
            MEDIA_EMBEDDING_AUDIO_OPTIONS,
          );
        } catch {
          /** Video containers without a decodable audio track remain searchable by frames. */
        }
        vector = audio
          ? normalizedMean(
              frameVector,
              normalize(await dependencies.embedAudio(audio)),
            )
          : frameVector;
      }

      const normalized = normalize(vector);
      const model = mediaEmbeddingVersion();
      await dependencies.persist(save.id, normalized, model);
      const embedded = { clipModel: model };
      if (
        kind !== "image" ||
        prefs?.enableAesthetic !== true ||
        !aestheticEnricher.eligible(save)
      ) {
        return { optimistic: embedded };
      }
      try {
        /** Style labels come from this same picture, so they don't need a model run of their own. */
        const labels = {
          aesthetic: await dependencies.labelPicture(vector),
          aestheticModel: model,
        };
        return { derived: labels, optimistic: { ...embedded, ...labels } };
      } catch {
        /** The vector is saved. The style label step is still queued and reads the picture itself. */
        return { optimistic: embedded };
      }
    },
  };
}

export const mediaEmbeddingEnricher =
  createMediaEmbeddingEnricher(defaultDependencies);
