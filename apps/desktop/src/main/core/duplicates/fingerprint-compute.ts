import { probeMediaDuration, sampleGrayFrames } from "../../lib/ffmpeg-frame";
import {
  DHASH_HEIGHT,
  DHASH_WIDTH,
  isLowDetailHash,
} from "../../lib/fingerprint/dhash";
import {
  encodeImagePrint,
  IMAGE_PRINT_DECODE_SIZE,
  imagePrintFromGray,
} from "../../lib/fingerprint/image-print";
import {
  detailedFrameCount,
  encodeVideoPrint,
  videoPrintFromFrames,
  videoSampleTimes,
} from "../../lib/fingerprint/video-print";
import { decodeHeicOnMacIfNeeded } from "../../lib/heic";
import { loadSharp } from "../../lib/sharp";
import { QueueWorkerAudioPrintResultSchema } from "../pipeline/worker-contract";
import { runQueueWorkerJob } from "../pipeline/worker-host";
import { binariesAvailable } from "../refresh/binaries";
import { FFMPEG_UNAVAILABLE, FINGERPRINT_ALGORITHMS } from "./fingerprints";
import type { FingerprintAlgorithm, FingerprintStatus } from "./fingerprints";

export interface FingerprintOutcome {
  status: FingerprintStatus;
  value?: Uint8Array;
  error?: string;
}

const MIN_DETAILED_FRAMES = 5;

export async function imageFingerprint(
  source: string | Buffer,
): Promise<FingerprintOutcome> {
  const sharp = await loadSharp();
  const decoded = await decodeHeicOnMacIfNeeded(
    source,
    IMAGE_PRINT_DECODE_SIZE,
  );
  const pixels = await sharp(decoded ?? source, { pages: 1 })
    .rotate()
    .resize(IMAGE_PRINT_DECODE_SIZE, IMAGE_PRINT_DECODE_SIZE, { fit: "fill" })
    .greyscale()
    .raw()
    .toBuffer();
  const print = imagePrintFromGray({
    pixels,
    width: IMAGE_PRINT_DECODE_SIZE,
    height: IMAGE_PRINT_DECODE_SIZE,
  });
  if (isLowDetailHash(print.full)) return { status: "low-detail" };
  return { status: "ok", value: encodeImagePrint(print) };
}

async function videoFingerprint(path: string): Promise<FingerprintOutcome> {
  const duration = await probeMediaDuration(path);
  if (!duration) return { status: "failed", error: "No readable duration" };
  const plan = videoSampleTimes(duration);
  const frames = await sampleGrayFrames(path, {
    windowSeconds: plan.windowSeconds,
    count: plan.count,
    width: DHASH_WIDTH,
    height: DHASH_HEIGHT,
  });
  if (!frames?.length) return { status: "failed", error: "No frames decoded" };
  const print = videoPrintFromFrames(
    duration,
    plan.windowSeconds / frames.length,
    frames,
  );
  if (detailedFrameCount(print) < MIN_DETAILED_FRAMES) {
    return { status: "low-detail" };
  }
  return { status: "ok", value: encodeVideoPrint(print) };
}

async function audioFingerprint(path: string): Promise<FingerprintOutcome> {
  const result = await runQueueWorkerJob({
    operation: "audio_print",
    sourcePath: path,
    /** No task owns a fingerprint, so there is no lease to fence. */
    leaseToken: "fingerprint",
    cancellationFence: 0,
  });
  return QueueWorkerAudioPrintResultSchema.parse(result);
}

export async function computeFingerprint(
  algorithm: FingerprintAlgorithm,
  path: string,
): Promise<FingerprintOutcome> {
  if (algorithm.needsFfmpeg && !binariesAvailable().ffmpeg) {
    return { status: "unsupported", error: FFMPEG_UNAVAILABLE };
  }
  switch (algorithm.algorithm) {
    case FINGERPRINT_ALGORITHMS.image.algorithm:
      return imageFingerprint(path);
    case FINGERPRINT_ALGORITHMS.video.algorithm:
      return videoFingerprint(path);
    case FINGERPRINT_ALGORITHMS.audio.algorithm:
      return audioFingerprint(path);
    default:
      return { status: "unsupported", error: "Unknown algorithm" };
  }
}
