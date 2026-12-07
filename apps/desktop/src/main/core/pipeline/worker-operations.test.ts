import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeAudioPrint } from "../../lib/fingerprint/audio-print";
import { binariesAvailable } from "../refresh/binaries";
import {
  QueueWorkerAudioPrintResultSchema,
  QueueWorkerResponseSchema,
} from "./worker-contract";
import { executeQueueWorkerRequest } from "./worker-operations";

const SAMPLE_RATE = 8000;

/** A mono 16-bit WAV of a tone that keeps changing pitch, so its print has detail. */
function sweepWav(seconds: number): Buffer {
  const samples = SAMPLE_RATE * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    const time = index / SAMPLE_RATE;
    const tone = Math.sin(2 * Math.PI * (400 + 120 * time) * time);
    wav.writeInt16LE(Math.round(tone * 12_000), 44 + index * 2);
  }
  return wav;
}

describe.skipIf(!binariesAvailable().ffmpeg)("audio_print", () => {
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "pond-audio-print-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns a print that survives the trip back from a worker", async () => {
    const sourcePath = join(root, "sweep.wav");
    await writeFile(sourcePath, sweepWav(5));

    const response = QueueWorkerResponseSchema.parse(
      await executeQueueWorkerRequest({
        operation: "audio_print",
        jobId: "job",
        leaseToken: "lease",
        cancellationFence: 0,
        sourcePath,
      }),
    );

    const outcome = QueueWorkerAudioPrintResultSchema.parse(
      response.ok ? response.result : null,
    );
    expect(outcome.status).toBe("ok");
    const print = decodeAudioPrint(outcome.value ?? new Uint8Array());
    expect(print?.durationSeconds).toBeCloseTo(5, 1);
    expect(print?.frames.length).toBeGreaterThan(100);
  });
});
