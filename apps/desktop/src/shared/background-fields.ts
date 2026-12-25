import type { Save } from "@pond/schema/db";
import type { WireSyncAction } from "./wire";

type SaveFields = ReadonlyArray<keyof Save>;

/** Written while Pond indexes a Save. No count, filter, sort or search reads them. */
export const BACKGROUND_FIELDS = [
  "embedding",
  "embeddingModel",
  "embeddingInput",
  "clipEmbedding",
  "clipModel",
  "phash",
  "blurhash",
  "aesthetic",
  "aestheticModel",
  "captionModel",
  "ocrModel",
  "transcriptModel",
  "sensitiveModel",
  "suggestedTags",
  "suggestedTagsModel",
] as const satisfies SaveFields;

/** Also written while indexing, but a search or a filter can read them. */
export const SEARCHED_BACKGROUND_FIELDS = [
  "caption",
  "ocrText",
  "transcript",
  "sensitiveScore",
  "dominantColors",
  "primaryColor",
] as const satisfies SaveFields;

const UNREAD: ReadonlySet<string> = new Set(BACKGROUND_FIELDS);
const UNREAD_WITHOUT_SEARCH: ReadonlySet<string> = new Set([
  ...BACKGROUND_FIELDS,
  ...SEARCHED_BACKGROUND_FIELDS,
]);

/**
 * Whether a sync action changed nothing a list or count shows, so asking the Library again would return the same answer.
 * Anything unexpected, such as a new Save, a missing patch or an unlisted field, counts as a change.
 */
export function isBackgroundWrite(
  action: WireSyncAction,
  { searching }: { searching: boolean },
): boolean {
  const { data } = action;
  if (action.modelName !== "save" || action.action !== "U") return false;
  if (!data || Array.isArray(data)) return false;
  const fields = Object.keys(data);
  const unread = searching ? UNREAD : UNREAD_WITHOUT_SEARCH;
  return fields.length > 0 && fields.every((field) => unread.has(field));
}
