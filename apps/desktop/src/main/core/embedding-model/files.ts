import type { PinnedModelFile } from "../model-download";

export const EMBEDDING_MODEL_DTYPE = "q4";

/** Every file the text model reads, pinned so an interrupted or corrupt cache is detected and repaired instead of failing every load. */
export const EMBEDDING_MODEL_FILES: ReadonlyArray<PinnedModelFile> = [
  {
    file: "config.json",
    size: 5031,
    sha256: "8d011bfe08b5e345bbe0b81e5c6fd02c381920b345b986047bc2a33ce7b90d1d",
  },
  {
    file: "tokenizer.json",
    size: 32_170_510,
    sha256: "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
  },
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
