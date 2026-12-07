import { decodeAudioSamples } from "../../lib/ffmpeg-audio";
import { probeMediaDuration } from "../../lib/ffmpeg-frame";
import {
  AUDIO_PRINT_MAX_SECONDS,
  AUDIO_PRINT_SAMPLE_RATE,
  audioPrintFromSamples,
  encodeAudioPrint,
  isSilent,
} from "../../lib/fingerprint/audio-print";
import type { FingerprintOutcome } from "./fingerprint-compute";

/** FFmpeg reports a file with no audio stream as a mapping error; that file will never have a print. */
const NO_AUDIO_STREAM =
  /does not contain any stream|matches no streams|Output file is empty/i;

/** Two minutes of audio take thousands of FFTs, so queue workers run this instead of the main thread. */
export async function audioFingerprint(
  path: string,
): Promise<FingerprintOutcome> {
  const duration = await probeMediaDuration(path);
  if (!duration) return { status: "failed", error: "No readable duration" };
  let samples: Float32Array;
  try {
    ({ audio: samples } = await decodeAudioSamples(
      path,
      AUDIO_PRINT_SAMPLE_RATE * AUDIO_PRINT_MAX_SECONDS,
      0,
      AUDIO_PRINT_SAMPLE_RATE,
    ));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (NO_AUDIO_STREAM.test(message)) {
      return { status: "unsupported", error: "No audio track" };
    }
    throw error;
  }
  if (samples.length === 0) {
    return { status: "unsupported", error: "No audio track" };
  }
  if (isSilent(samples)) {
    return { status: "low-detail" };
  }
  const print = audioPrintFromSamples(samples, duration);
  if (print.frames.length === 0) return { status: "low-detail" };
  return { status: "ok", value: encodeAudioPrint(print) };
}
