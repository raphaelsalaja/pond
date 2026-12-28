import type { NewSave, Save } from "@pond/schema/db";
import { InboxStateSchema } from "@pond/schema/inbox";
import type { InboxFields, InboxState } from "@pond/schema/inbox";
import {
  ARTICLE_FILE,
  TEXT_THUMBNAIL_FILE,
  TEXT_THUMBNAIL_WEBP_FILE,
  THUMBNAIL_DARK_FILE,
} from "@shared/save-file-names";
import { z } from "zod";
import { canonicalSourceId } from "./duplicate-source-id";

export const INFO_FILE = "info.json";
/** Video previews Pond converts for playback. A cache, so it's never backed up or synced. */
export const VIDEO_CACHE_DIR = "_video_cache";
export const SOURCE_FILE = "source.json";
export const ENRICHMENT_FILE = "enrichment.json";
export const USER_TITLE_FILE = "user-title.json";
export const FONT_ACTIVATION_FILE = "font-activation.json";
/** A Save's text vector for search by meaning, kept so other computers reuse it. */
export const VECTOR_FILE = "embedding.json";

/** Names Pond writes into a Save folder itself; compared in lowercase because macOS and Windows folders ignore case. */
const POND_SAVE_FILES: ReadonlySet<string> = new Set([
  INFO_FILE,
  SOURCE_FILE,
  ENRICHMENT_FILE,
  VECTOR_FILE,
  USER_TITLE_FILE,
  FONT_ACTIVATION_FILE,
  ARTICLE_FILE,
  TEXT_THUMBNAIL_FILE,
  TEXT_THUMBNAIL_WEBP_FILE,
  THUMBNAIL_DARK_FILE,
]);

/**
 * A Save's own file must never take a name Pond writes next to it: renaming over
 * `info.json` would replace the Save's record, and `{name}_thumbnail.png` would be
 * read as its Thumbnail. Hidden names are left to Pond's staging and system files.
 */
export function isReservedSaveFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    POND_SAVE_FILES.has(lower) ||
    lower.startsWith(".") ||
    lower.endsWith("_thumbnail.png") ||
    lower.endsWith("_thumbnail.webp")
  );
}
export const INFO_SCHEMA = 4 as const;

export interface InfoFile {
  kind: string;
  path: string;
  sha256: string;
  size: number;
  sourceUrl?: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

export type SaveUserData = Pick<
  Save,
  | "rating"
  | "favorite"
  | "dominantColors"
  | "primaryColor"
  | "rotate"
  | "flipX"
  | "flipY"
  | "crop"
>;

/** Absent means the Save was never sent to the Inbox. */
export interface InfoInbox {
  state: InboxState;
  until?: string;
}

export interface InfoDoc {
  userData?: SaveUserData;
  inbox?: InfoInbox;
  schema: typeof INFO_SCHEMA;
  id: string;
  source: string;
  sourceId: string;
  importedFrom?: string;
  url: string;
  title: string | null;
  description: string | null;
  author: string | null;
  lang: string | null;
  siteName: string | null;
  notes: string | null;
  tags: Array<string>;
  folderIds: Array<string>;
  mediaType: string | null;
  coverIndex: number;
  width: number | null;
  height: number | null;
  publishedAt: string | null;
  savedAt: string | null;
  createdAt: string | null;
  deletedAt: string | null;
  files: Array<InfoFile>;
}

const nullableText = z.string().nullable().catch(null);

export const StoredInfoDocSchema = z.object({
  userData: z
    .object({
      rating: z.number().min(0).max(5).nullable(),
      favorite: z.boolean().catch(false),
      dominantColors: z.array(z.string()),
      primaryColor: z
        .string()
        .nullish()
        .catch(null)
        .transform((value) => value ?? null),
      rotate: z.number(),
      flipX: z.boolean(),
      flipY: z.boolean(),
      crop: z
        .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
        .nullable(),
    })
    .optional(),
  inbox: z
    .object({ state: InboxStateSchema, until: z.string().optional() })
    .optional()
    .catch(undefined),
  schema: z.number().int().optional(),
  id: z.string().catch(""),
  source: z.string().catch(""),
  sourceId: z.string().catch(""),
  importedFrom: z.string().optional().catch(undefined),
  url: z.string().catch(""),
  title: nullableText,
  description: nullableText,
  author: nullableText,
  lang: nullableText,
  siteName: nullableText,
  notes: nullableText,
  tags: z.array(z.string()).catch([]),
  folderIds: z.array(z.string()).catch([]),
  mediaType: nullableText,
  coverIndex: z.number().int().nonnegative().catch(0),
  width: z.number().nullable().catch(null),
  height: z.number().nullable().catch(null),
  publishedAt: nullableText,
  savedAt: nullableText,
  createdAt: nullableText,
  deletedAt: nullableText,
  files: z
    .array(
      z.object({
        kind: z.string().catch("other"),
        path: z.string().catch(""),
        sha256: z.string().catch(""),
        size: z.number().catch(0),
        sourceUrl: z.string().optional().catch(undefined),
        mimeType: z.string().optional().catch(undefined),
        width: z.number().optional().catch(undefined),
        height: z.number().optional().catch(undefined),
      }),
    )
    .catch([]),
});

export type StoredInfoDoc = z.infer<typeof StoredInfoDocSchema>;

export function infoFilesFromSave(files: Save["files"]): Array<InfoFile> {
  return files.map((file) => ({
    kind: file.kind,
    path: file.path,
    sha256: file.sha256,
    size: file.size,
    mimeType: file.mimeType ?? undefined,
    width: file.width ?? undefined,
    height: file.height ?? undefined,
    sourceUrl: file.sourceUrl ?? undefined,
  }));
}

function toIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function infoInbox(
  state: InboxState | null | undefined,
  until: number | null | undefined,
): InfoInbox | undefined {
  if (!state) {
    return undefined;
  }
  return state === "snoozed" && until !== null && until !== undefined
    ? { state, until: new Date(until).toISOString() }
    : { state };
}

export function inboxFromInfo(inbox: InfoInbox | undefined): InboxFields {
  const until = inbox?.until ? Date.parse(inbox.until) : Number.NaN;
  return {
    inboxState: inbox?.state ?? null,
    inboxUntil:
      inbox?.state === "snoozed" && Number.isFinite(until) ? until : null,
  };
}

export function infoDocFromSave(
  save: NewSave,
  files: Array<InfoFile>,
  folderIds: Array<string> = [],
): InfoDoc {
  return {
    userData: {
      rating: save.rating ?? null,
      favorite: save.favorite ?? false,
      dominantColors: save.dominantColors ?? [],
      primaryColor: save.primaryColor ?? null,
      rotate: save.rotate ?? 0,
      flipX: save.flipX ?? false,
      flipY: save.flipY ?? false,
      crop: save.crop ?? null,
    },
    inbox: infoInbox(save.inboxState, save.inboxUntil),
    schema: INFO_SCHEMA,
    id: save.id,
    source: save.source,
    sourceId: canonicalSourceId(save.sourceId),
    ...(save.importedFrom && { importedFrom: save.importedFrom }),
    url: save.url,
    title: save.title ?? null,
    description: save.description ?? null,
    author: save.author ?? null,
    lang: save.lang ?? null,
    siteName: save.siteName ?? null,
    notes: save.notes ?? null,
    tags: save.tags ?? [],
    folderIds: folderIds ?? [],
    mediaType: save.mediaType ?? null,
    coverIndex: save.coverIndex ?? 0,
    width: save.width ?? null,
    height: save.height ?? null,
    publishedAt: toIso(save.publishedAt),
    savedAt: toIso(save.savedAt),
    createdAt: toIso(save.createdAt),
    deletedAt: toIso(save.deletedAt),
    files,
  };
}

const EXPORTED_SAVE_FIELDS = [
  "files",
  "rating",
  "favorite",
  "dominantColors",
  "primaryColor",
  "rotate",
  "flipX",
  "flipY",
  "crop",
  "inboxState",
  "inboxUntil",
  "importedFrom",
  "url",
  "title",
  "description",
  "author",
  "lang",
  "siteName",
  "notes",
  "tags",
  "folderIds",
  "mediaType",
  "coverIndex",
  "width",
  "height",
  "publishedAt",
  "deletedAt",
] as const;

const EXPORTED_FIELD_SET = new Set<string>(EXPORTED_SAVE_FIELDS);

export function patchTouchesInfo(patch: Partial<Save>): boolean {
  return Object.keys(patch).some((key) => EXPORTED_FIELD_SET.has(key));
}

export function applyPatchToInfo(
  info: StoredInfoDoc,
  patch: Partial<Save>,
): InfoDoc {
  const next: InfoDoc = {
    ...info,
    userData: info.userData,
    notes: info.notes ?? null,
    schema: INFO_SCHEMA,
  };
  const userFields = [
    "rating",
    "favorite",
    "dominantColors",
    "primaryColor",
    "rotate",
    "flipX",
    "flipY",
    "crop",
  ] as const;
  if (userFields.some((key) => patch[key] !== undefined)) {
    next.userData = {
      rating: info.userData?.rating ?? null,
      favorite: info.userData?.favorite ?? false,
      dominantColors: info.userData?.dominantColors ?? [],
      primaryColor: info.userData?.primaryColor ?? null,
      rotate: info.userData?.rotate ?? 0,
      flipX: info.userData?.flipX ?? false,
      flipY: info.userData?.flipY ?? false,
      crop: info.userData?.crop ?? null,
    };
    if (patch.rating !== undefined) {
      next.userData.rating = patch.rating;
    }
    if (patch.favorite !== undefined) {
      next.userData.favorite = patch.favorite ?? false;
    }
    if (patch.dominantColors !== undefined) {
      next.userData.dominantColors = patch.dominantColors ?? [];
    }
    if (patch.primaryColor !== undefined) {
      next.userData.primaryColor = patch.primaryColor;
    }
    if (patch.rotate !== undefined) {
      next.userData.rotate = patch.rotate ?? 0;
    }
    if (patch.flipX !== undefined) {
      next.userData.flipX = patch.flipX ?? false;
    }
    if (patch.flipY !== undefined) {
      next.userData.flipY = patch.flipY ?? false;
    }
    if (patch.crop !== undefined) {
      next.userData.crop = patch.crop;
    }
  }

  if (patch.inboxState !== undefined || patch.inboxUntil !== undefined) {
    const current = inboxFromInfo(info.inbox);
    next.inbox = infoInbox(
      patch.inboxState !== undefined ? patch.inboxState : current.inboxState,
      patch.inboxUntil !== undefined ? patch.inboxUntil : current.inboxUntil,
    );
  }
  if (patch.files !== undefined) {
    next.files = infoFilesFromSave(patch.files);
  }
  if (patch.importedFrom !== undefined) {
    next.importedFrom = patch.importedFrom ?? undefined;
  }
  if (patch.url !== undefined) {
    next.url = patch.url;
  }
  if (patch.title !== undefined) {
    next.title = patch.title ?? null;
  }
  if (patch.description !== undefined) {
    next.description = patch.description ?? null;
  }
  if (patch.author !== undefined) {
    next.author = patch.author ?? null;
  }
  if (patch.lang !== undefined) {
    next.lang = patch.lang ?? null;
  }
  if (patch.siteName !== undefined) {
    next.siteName = patch.siteName ?? null;
  }
  if (patch.notes !== undefined) {
    next.notes = patch.notes ?? null;
  }
  if (patch.tags !== undefined) {
    next.tags = patch.tags ?? [];
  }
  if ("folderIds" in patch) {
    const parsed = z.array(z.string()).safeParse(patch.folderIds);
    if (parsed.success) next.folderIds = parsed.data;
  }
  if (patch.mediaType !== undefined) {
    next.mediaType = patch.mediaType ?? null;
  }
  if (patch.coverIndex !== undefined) {
    next.coverIndex = patch.coverIndex ?? 0;
  }
  if (patch.width !== undefined) {
    next.width = patch.width ?? null;
  }
  if (patch.height !== undefined) {
    next.height = patch.height ?? null;
  }
  if (patch.publishedAt !== undefined) {
    next.publishedAt = toIso(patch.publishedAt);
  }
  if (patch.deletedAt !== undefined) {
    next.deletedAt = toIso(patch.deletedAt);
  }
  return next;
}

/** Fields people edit. Another Mac can change them while this index still holds older values. */
const PERSON_FIELDS = [
  "title",
  "notes",
  "tags",
  "deletedAt",
  "inboxState",
  "inboxUntil",
  "rating",
  "favorite",
  "rotate",
  "flipX",
  "flipY",
  "crop",
] as const satisfies ReadonlyArray<keyof Save>;

export type PersonField = (typeof PERSON_FIELDS)[number];

/**
 * Rewrites a record that changed on disk since the index last read it, such as one
 * synced from another Mac. The index row supplies everything Pond derives, while the
 * file keeps its Folders and the fields people edit, unless the caller changed them.
 */
export function mergeIntoNewerInfo(
  disk: StoredInfoDoc,
  save: Save,
  changed: ReadonlySet<PersonField>,
): InfoDoc {
  const patch: Partial<Save> = { ...save };
  for (const key of PERSON_FIELDS) {
    if (!changed.has(key)) {
      Reflect.deleteProperty(patch, key);
    }
  }
  return applyPatchToInfo(disk, patch);
}

export function personFieldsIn(patch: Partial<NewSave>): Set<PersonField> {
  return new Set(PERSON_FIELDS.filter((key) => patch[key] !== undefined));
}
