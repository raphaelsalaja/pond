import type { Save } from "@pond/schema/db";
import type {
  Capture,
  CaptureAuthor,
  CaptureMetrics,
  RawJson,
} from "@pond/schema/raw";
import { storedCaptureIsRicher } from "./harvest-policy";
import type { EnqueueSeed } from "./seed";

type StoredSave = Pick<
  Save,
  | "rawJson"
  | "title"
  | "description"
  | "author"
  | "mediaUrl"
  | "mediaType"
  | "publishedAt"
  | "lang"
>;

/**
 * The Seed to write when ingest restarts for a Save that may already hold a Capture. The richer
 * Capture keeps its media and harvest time, and the other one only fills what it lacks. Keeping the
 * harvest time means a stale Capture is still harvested again instead of passing as fresh.
 */
export function reseedKeepingRicher(
  current: StoredSave,
  seed: EnqueueSeed,
): EnqueueSeed {
  const stored = current.rawJson;
  if (!stored?.capture) return seed;
  const storedWins = storedCaptureIsRicher(stored, seed.rawJson);
  const [winner, other] = storedWins
    ? [stored, seed.rawJson]
    : [seed.rawJson, stored];
  const rawJson: RawJson = {
    ...winner,
    capture: fillCapture(winner.capture, other.capture),
  };
  if (stored.ytdlp) rawJson.ytdlp = stored.ytdlp;

  const [first, second] = storedWins ? [current, seed] : [seed, current];
  return {
    rawJson,
    title: first.title || second.title,
    description: first.description || second.description,
    author: first.author || second.author,
    mediaUrl: first.mediaUrl || second.mediaUrl,
    mediaType: first.mediaType || second.mediaType,
    publishedAt: first.publishedAt ?? second.publishedAt,
    lang: first.lang || second.lang,
  };
}

/** Extras stay with their own Capture: they hold text offsets and download markers that don't fit another one. */
function fillCapture(capture: Capture, other: Capture): Capture {
  return {
    ...fillMissing(capture, other),
    author: fillOptional(capture.author, other.author),
    metrics: fillOptional(capture.metrics, other.metrics),
    extras: capture.extras,
  };
}

function fillOptional<T extends CaptureAuthor | CaptureMetrics>(
  value: T | undefined,
  other: T | undefined,
): T | undefined {
  if (!value || !other) return value ?? other;
  return fillMissing(value, other);
}

function fillMissing<T extends Capture | CaptureAuthor | CaptureMetrics>(
  value: T,
  other: T,
): T {
  const filled = { ...value };
  for (const key in other) {
    const current = filled[key];
    if (current === undefined || current === null || current === "") {
      filled[key] = other[key];
    }
  }
  return filled;
}
