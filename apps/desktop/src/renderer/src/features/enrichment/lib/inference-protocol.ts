import type { EmbeddingFrame, FRAME_TOKENS } from "@shared/embedding-contracts";
import type { FlorenceTask } from "./inference-core";

export interface SerializedImage {
  data: ArrayBuffer;
  width: number;
  height: number;
  channels: 1 | 2 | 3 | 4;
}

export interface SerializedVideoFrame {
  image: SerializedImage;
  timestamp: number;
}

export type InferenceRequest =
  | { id: number; op: "dispose" }
  | {
      id: number;
      op: "florence";
      image: SerializedImage;
      task: FlorenceTask;
    }
  | { id: number; op: "clipImage"; image: SerializedImage }
  | {
      id: number;
      op: "embeddingFrames";
      images: Array<SerializedImage>;
      kind: keyof typeof FRAME_TOKENS;
    }
  | {
      id: number;
      op: "sensitiveContent";
      images: Array<SerializedImage>;
    }
  | { id: number; op: "embedTexts"; texts: Array<string> }
  | { id: number; op: "embedAudio"; audio: Float32Array }
  | {
      id: number;
      op: "embedVideoFrames";
      frames: Array<SerializedVideoFrame>;
      duration: number;
    }
  | { id: number; op: "transcribe"; audio: Float32Array };

export type InferenceResult =
  | string
  | Array<number>
  | Float32Array
  | Array<Float32Array>
  | Array<EmbeddingFrame>;

export type InferenceResponse =
  | { id: number; ok: true; result: InferenceResult }
  | { id: number; ok: false; error: string };
