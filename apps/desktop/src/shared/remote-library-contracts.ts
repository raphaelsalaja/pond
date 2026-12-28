import type { ApiSave, ApiSaveText } from "@pond/schema/api";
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

export const RemotePageInputSchema = z.object({
  offset: z.number().int().min(0),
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
  list(offset: number): Promise<OkResult<RemoteSavesPage>>;
  search(query: string): Promise<OkResult<RemoteSavesPage>>;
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
  openUrl: "pond:remote-library-open-url",
} as const;
