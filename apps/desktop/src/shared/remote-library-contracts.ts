import { API_SAVE_TITLE_MAX } from "@pond/schema/api";
import type { ApiFolder, ApiSave, ApiSaveText, ApiTag } from "@pond/schema/api";
import { QuerySchema } from "@pond/schema/filters";
import type { Query } from "@pond/schema/filters/types";
import { z } from "zod";
import type { OkResult } from "./query-contracts-shared";

/** The port `Pond --server` listens on unless told otherwise. */
export const REMOTE_SERVER_DEFAULT_PORT = 41_620;

/** Saves per page in the Remote Library window. */
export const REMOTE_LIBRARY_PAGE_SIZE = 60;

export const RemoteConnectInputSchema = z.object({
  address: z.string().trim().min(1).max(2048),
  token: z.string().trim().min(1).max(4096),
});
export type RemoteConnectInput = z.infer<typeof RemoteConnectInputSchema>;

/** The most Saves the server returns in one page. */
export const REMOTE_LIBRARY_MAX_PAGE = 1000;

export const RemotePageInputSchema = z.object({
  offset: z.number().int().min(0),
  /** Saves to return, `REMOTE_LIBRARY_PAGE_SIZE` when absent. */
  limit: z.number().int().min(1).max(REMOTE_LIBRARY_MAX_PAGE).optional(),
});

export const RemoteSearchInputSchema = z.object({
  query: z.string().trim().min(1).max(4096),
});

export const RemoteSaveIdInputSchema = z.object({ id: z.string().min(1) });

export const RemoteEnqueueInputSchema = z.object({
  url: z.string().trim().min(1).max(8192),
});

const RemoteTagListSchema = z
  .array(z.string().trim().min(1).max(200))
  .max(100)
  .default([]);

export const RemoteEditTagsInputSchema = z
  .object({
    id: z.string().min(1),
    add: RemoteTagListSchema,
    remove: RemoteTagListSchema,
  })
  .refine((input) => input.add.length + input.remove.length > 0);
export type RemoteEditTagsInput = z.input<typeof RemoteEditTagsInputSchema>;
export type RemoteEditTags = z.infer<typeof RemoteEditTagsInputSchema>;

/** Shown when a tag edit is outside what `RemoteEditTagsInputSchema` accepts. */
export const REMOTE_TAG_LIMITS_ERROR =
  "Pond can't send those tags. Use up to 100 tags of up to 200 characters each.";

const RemoteIdSchema = z.string().min(1);
const RemoteFolderListSchema = z.array(RemoteIdSchema).max(100).default([]);

/** One organizing edit to one Save. Each kind maps to a route the server already validates. */
/** The most characters a Save's name holds; the server refuses a longer one. */
export const REMOTE_SAVE_TITLE_MAX = API_SAVE_TITLE_MAX;

export const RemoteEditInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("folders"),
    id: RemoteIdSchema,
    add: RemoteFolderListSchema,
    remove: RemoteFolderListSchema,
  }),
  z.object({ kind: z.literal("trash"), id: RemoteIdSchema }),
  z.object({ kind: z.literal("restore"), id: RemoteIdSchema }),
  z.object({
    kind: z.literal("rating"),
    id: RemoteIdSchema,
    rating: z.number().int().min(0).max(5),
  }),
  z.object({
    kind: z.literal("favorite"),
    id: RemoteIdSchema,
    favorite: z.boolean(),
  }),
  z.object({
    kind: z.literal("note"),
    id: RemoteIdSchema,
    note: z.string().max(8192).nullable(),
  }),
  /** Gives the Save a name. The server keeps it over names it fetches later. */
  z.object({
    kind: z.literal("title"),
    id: RemoteIdSchema,
    title: z.string().trim().min(1).max(REMOTE_SAVE_TITLE_MAX),
  }),
]);
export type RemoteEditInput = z.input<typeof RemoteEditInputSchema>;
export type RemoteEdit = z.infer<typeof RemoteEditInputSchema>;

/** The most Saves one edit changes: every Save a folder, tag or Smart Folder shows. */
export const REMOTE_BULK_MAX = 500;
const RemoteIdListSchema = z.array(RemoteIdSchema).min(1).max(REMOTE_BULK_MAX);

/** One organizing edit to several Saves at once. Each kind maps to a route the server already validates. */
export const RemoteBulkEditInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tags"),
    ids: RemoteIdListSchema,
    add: RemoteTagListSchema,
    remove: RemoteTagListSchema,
  }),
  z.object({
    kind: z.literal("folders"),
    ids: RemoteIdListSchema,
    add: RemoteFolderListSchema,
    remove: RemoteFolderListSchema,
  }),
  z.object({ kind: z.literal("trash"), ids: RemoteIdListSchema }),
  z.object({ kind: z.literal("restore"), ids: RemoteIdListSchema }),
  z.object({
    kind: z.literal("rating"),
    ids: RemoteIdListSchema,
    rating: z.number().int().min(0).max(5),
  }),
  z.object({
    kind: z.literal("favorite"),
    ids: RemoteIdListSchema,
    favorite: z.boolean(),
  }),
]);
export type RemoteBulkEditInput = z.input<typeof RemoteBulkEditInputSchema>;
export type RemoteBulkEdit = z.infer<typeof RemoteBulkEditInputSchema>;

/** What an edit to several Saves did. */
export interface RemoteBulkResult {
  /** How many Saves the server changed. */
  changed: number;
  /** The Saves the edit was sent for. For Trash and restore, only the ones it moved. */
  ids: Array<string>;
  /** How many of the Saves asked for no longer exist on the server. Counted for Trash and restore only. */
  missing: number;
}

/** Shown when an edit to several Saves is outside what `RemoteBulkEditInputSchema` accepts. */
export const REMOTE_BULK_LIMITS_ERROR =
  "Pond can't send that change. Select up to 500 Saves.";

/** Shown when an edit is outside what `RemoteEditInputSchema` accepts. */
export const REMOTE_EDIT_LIMITS_ERROR =
  "Pond can't send that change. A note holds up to 8,192 characters and a name up to 200.";

export type RemoteFolder = ApiFolder;
export type RemoteTag = ApiTag;

/** A Smart Folder: a saved filter the server keeps. */
export interface RemoteView {
  id: string;
  name: string;
  /** The Smart Folder's own rules, as the server stores them. */
  query: Query;
  /** True when it sits in a group, whose rules it also answers to. */
  grouped: boolean;
}

/** A tag group and the tags in it. */
export interface RemoteTagGroup {
  name: string;
  tagNames: Array<string>;
}

/** The longest folder name the window sends. */
export const REMOTE_FOLDER_NAME_MAX = 200;

export const RemoteCreateFolderInputSchema = z.object({
  name: z.string().trim().min(1).max(REMOTE_FOLDER_NAME_MAX),
});

const FolderName = z.string().trim().min(1).max(REMOTE_FOLDER_NAME_MAX);
const EntryId = z.string().min(1).max(200);
const TagName = z.string().trim().min(1).max(200);

/** The Library's fixed lists: what needs review, what is in no folder, what has no tag, and Trash. */
export const REMOTE_PLACES = [
  "inbox",
  "uncategorized",
  "untagged",
  "trash",
] as const;
export type RemotePlace = (typeof REMOTE_PLACES)[number];

/** What the list of Saves is narrowed to: a folder, a tag, a Smart Folder or one of the Library's fixed lists. */
export const RemoteScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("folder"), id: EntryId }),
  z.object({ kind: z.literal("tag"), name: TagName }),
  z.object({ kind: z.literal("view"), id: EntryId }),
  z.object({ kind: z.literal("place"), place: z.enum(REMOTE_PLACES) }),
]);
export type RemoteScope = z.infer<typeof RemoteScopeSchema>;

/** A change to the Library's folders, tags, tag groups or Smart Folders, as the Remote Library window sends it. */
/** The most characters a Smart Folder's rules hold as JSON; longer rules are refused, not cut. */
export const REMOTE_RULES_MAX = 20_000;
/** The schema the Library window's own Smart Folders pass, with a size limit. */
const RemoteRulesSchema = z
  .custom<Query>((value) => QuerySchema.safeParse(value).success)
  /** Parsed again so only what the schema names is sent on. */
  .transform((value) => QuerySchema.parse(value))
  .refine((query) => JSON.stringify(query).length <= REMOTE_RULES_MAX);

export const RemoteOrganizeInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("folder.create"),
    name: FolderName,
    /** The folder to nest it in, or null for the top level. */
    parentId: EntryId.nullable(),
  }),
  z.object({ kind: z.literal("folder.rename"), id: EntryId, name: FolderName }),
  /** Removes the folder and its subfolders. Their Saves stay in the Library, out of Trash. */
  z.object({ kind: z.literal("folder.delete"), id: EntryId }),
  /**
   * Puts the folder in another folder, or at the top level when `parentId` is null, before the
   * sibling `beforeId` or last when that is left out. Its subfolders and Saves go with it.
   */
  z.object({
    kind: z.literal("folder.move"),
    id: EntryId,
    parentId: EntryId.nullable(),
    beforeId: EntryId.optional(),
  }),
  z.object({ kind: z.literal("tag.rename"), from: TagName, to: TagName }),
  z.object({
    kind: z.literal("tag.merge"),
    from: z.array(TagName).min(1).max(100),
    to: TagName,
  }),
  /** Takes the tag off every Save. */
  z.object({ kind: z.literal("tag.delete"), name: TagName }),
  /** Makes a tag that no Save has yet. */
  z.object({ kind: z.literal("tag.create"), name: TagName }),
  /** Makes a tag group with the tag's name and takes the tag off every Save. */
  z.object({ kind: z.literal("tag.toGroup"), name: TagName }),
  z.object({ kind: z.literal("group.create"), name: TagName }),
  z.object({ kind: z.literal("group.rename"), from: TagName, to: TagName }),
  /** Removes the group and keeps its tags. */
  z.object({ kind: z.literal("group.delete"), name: TagName }),
  /** Puts one group's tags in another and removes the first group. The tags stay. */
  z.object({ kind: z.literal("group.merge"), from: TagName, to: TagName }),
  z.object({ kind: z.literal("group.add"), tag: TagName, group: TagName }),
  z.object({ kind: z.literal("group.remove"), tag: TagName, group: TagName }),
  /** A Smart Folder that holds every Save in a folder, with a tag, or matching rules. */
  z.object({
    kind: z.literal("view.create"),
    name: FolderName,
    from: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("folder"), id: EntryId }),
      z.object({ kind: z.literal("tag"), name: TagName }),
      z.object({ kind: z.literal("rules"), query: RemoteRulesSchema }),
    ]),
  }),
  /** Replaces a Smart Folder's rules and nothing else about it. */
  z.object({
    kind: z.literal("view.update"),
    id: EntryId,
    query: RemoteRulesSchema,
  }),
  z.object({ kind: z.literal("view.rename"), id: EntryId, name: FolderName }),
  /** Removes the Smart Folder and keeps its Saves. */
  z.object({ kind: z.literal("view.delete"), id: EntryId }),
]);
export type RemoteOrganizeInput = z.input<typeof RemoteOrganizeInputSchema>;
export type RemoteOrganize = z.infer<typeof RemoteOrganizeInputSchema>;

/** The most Saves a folder, tag or Smart Folder shows: one page of the server's query. */
export const REMOTE_BROWSE_LIMIT = 500;
/** Shown for a Smart Folder the server holds but can't run, such as one made with a filter it doesn't know. */
export const REMOTE_VIEW_UNOPENABLE_ERROR =
  "Pond can't open this Smart Folder from here. Open it in Pond on the server.";
export const REMOTE_SCOPE_ERROR = "Pond can't open that. Choose it again.";
/** Shown when a tag name has nothing the server keeps: it strips everything but letters, numbers, spaces and / : . - */
export const REMOTE_TAG_NAME_ERROR =
  "Enter a tag name with letters or numbers.";

/** How long the window reuses the tag groups it last read, when nothing changed them here. */
export const REMOTE_GROUPS_FRESH_MS = 60_000;

/** Shown when a change is outside what `RemoteOrganizeInputSchema` accepts. */
export const REMOTE_ORGANIZE_LIMITS_ERROR =
  "Pond can't send that change. A name holds up to 200 characters. A Smart Folder's rules must be complete and not too long.";

/** Shown when a folder name is outside what `RemoteCreateFolderInputSchema` accepts. */
export const REMOTE_FOLDER_NAME_ERROR =
  "Pond can't send that name. A folder name holds up to 200 characters.";

export interface RemoteServer {
  /** The address as Pond reaches it, such as `http://100.64.0.2:41620`. */
  address: string;
  libraryName: string;
  libraryId: string;
  version: string;
  saveCount: number;
}

export type RemoteLibraryState =
  | { status: "disconnected" }
  | { status: "connected"; server: RemoteServer }
  /** A remembered server didn't answer; the window offers to retry or forget it. */
  | { status: "unreachable"; address: string; message: string };

export type RemoteSave = ApiSave;

export interface RemoteSavesPage {
  saves: Array<RemoteSave>;
  hasMore: boolean;
}

export interface RemoteLibraryApi {
  state(): Promise<RemoteLibraryState>;
  connect(
    input: RemoteConnectInput,
  ): Promise<OkResult<{ server: RemoteServer }>>;
  disconnect(): Promise<void>;
  /** A page of the newest Saves, `REMOTE_LIBRARY_PAGE_SIZE` long unless `limit` says otherwise. */
  list(offset: number, limit?: number): Promise<OkResult<RemoteSavesPage>>;
  search(query: string): Promise<OkResult<RemoteSavesPage>>;
  /** The Saves in a folder, with a tag or in a Smart Folder, up to `REMOTE_BROWSE_LIMIT`. */
  browse(scope: RemoteScope): Promise<OkResult<RemoteSavesPage>>;
  /** The server's Smart Folders. */
  views(): Promise<OkResult<{ views: Array<RemoteView> }>>;
  /** A `data:` URL, so the server token never reaches the page. */
  thumbnail(id: string): Promise<string | null>;
  text(id: string): Promise<OkResult<{ text: ApiSaveText }>>;
  save(url: string): Promise<OkResult<{ id: string; created: boolean }>>;
  /**
   * Resolves with the Save as the server holds it after the edit.
   * `save` is null when the server applied the edit but the Save couldn't be read back.
   */
  editTags(
    input: RemoteEditTagsInput,
  ): Promise<OkResult<{ save: RemoteSave | null }>>;
  /**
   * Resolves with the Save as the server holds it after the edit, trashed or not.
   * `save` is null when the server applied the edit but the Save couldn't be read back.
   */
  edit(input: RemoteEditInput): Promise<OkResult<{ save: RemoteSave | null }>>;
  /** Makes one edit to several Saves. `changed` is how many the server changed. */
  editMany(input: RemoteBulkEditInput): Promise<OkResult<RemoteBulkResult>>;
  folders(): Promise<OkResult<{ folders: Array<RemoteFolder> }>>;
  /** Creates a folder at the top level of the server's Library. */
  createFolder(name: string): Promise<OkResult<{ folder: RemoteFolder }>>;
  /** Every tag in the server's Library, and its tag groups. */
  tags(): Promise<
    OkResult<{ tags: Array<RemoteTag>; groups: Array<RemoteTagGroup> }>
  >;
  /** Changes a folder, tag or tag group in the server's Library. */
  /** `affected` is how many records the server says it changed, or null when it doesn't say. */
  organize(
    input: RemoteOrganizeInput,
  ): Promise<OkResult<{ affected: number | null }>>;
  openUrl(url: string): Promise<void>;
}

export const REMOTE_LIBRARY_IPC = {
  state: "pond:remote-library-state",
  connect: "pond:remote-library-connect",
  disconnect: "pond:remote-library-disconnect",
  list: "pond:remote-library-list",
  search: "pond:remote-library-search",
  thumbnail: "pond:remote-library-thumbnail",
  text: "pond:remote-library-text",
  save: "pond:remote-library-save",
  editTags: "pond:remote-library-edit-tags",
  edit: "pond:remote-library-edit",
  editMany: "pond:remote-library-edit-many",
  folders: "pond:remote-library-folders",
  createFolder: "pond:remote-library-create-folder",
  organize: "pond:remote-library-organize",
  tags: "pond:remote-library-tags",
  browse: "pond:remote-library-browse",
  views: "pond:remote-library-views",
  openUrl: "pond:remote-library-open-url",
} as const;
