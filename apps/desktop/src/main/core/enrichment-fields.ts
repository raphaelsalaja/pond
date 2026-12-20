import type { NewSave, Save } from "@pond/schema/db";

const ENRICHMENT_KEYS = [
  "phash",
  "blurhash",
  "caption",
  "captionModel",
  "ocrText",
  "ocrModel",
  "transcript",
  "transcriptModel",
  "aesthetic",
  "aestheticModel",
  "sensitiveScore",
  "sensitiveModel",
  "autoTitleModel",
  "suggestedTags",
  "suggestedTagsModel",
  "dominantColors",
] as const satisfies ReadonlyArray<keyof Save>;

export type EnrichmentFields = Partial<
  Pick<Save, (typeof ENRICHMENT_KEYS)[number]>
>;

export function patchTouchesEnrichment(patch: Partial<NewSave>): boolean {
  return ENRICHMENT_KEYS.some((key) => patch[key] !== undefined);
}
