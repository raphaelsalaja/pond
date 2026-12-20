export const AGENT_DERIVED_MODEL_PREFIX = "agent:";
export const MAX_CAPTION_CHARACTERS = 500;
export const MAX_OCR_CHARACTERS = 16_000;

export const DERIVED_TEXT_FIELDS = [
  ["caption", "captionModel"],
  ["ocrText", "ocrModel"],
  ["transcript", "transcriptModel"],
] as const;
