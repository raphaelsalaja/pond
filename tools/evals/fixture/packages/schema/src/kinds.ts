export const SAVE_KINDS = [
  "article",
  "image",
  "note",
  "video",
] as const;

export type SaveKind = (typeof SAVE_KINDS)[number];
