import {
  ApiAppInfoSchema,
  ApiEditResultSchema,
  ApiEnqueueResultSchema,
  ApiErrorBodySchema,
  ApiErrorSchema,
  ApiFolderSchema,
  ApiJsonSchema,
  ApiLibraryInfoSchema,
  ApiSaveSchema,
  ApiQueryPageSchema,
  ApiSaveTextSchema,
  ApiTagSchema,
  ApiViewSchema,
  ApiSearchResultSchema,
  apiSuccessSchema,
} from "@pond/schema/api";
import type {
  ApiLibraryQueryRequest,
  ApiSaveText,
  ApiThumbnailSize,
  ApiView,
} from "@pond/schema/api";
import type { JsonValue } from "@pond/schema/json";
import { labelKey, tagKey } from "@pond/schema/label-name";
import { z } from "zod";
import {
  REMOTE_BROWSE_LIMIT,
  REMOTE_LIBRARY_PAGE_SIZE,
  REMOTE_SERVER_DEFAULT_PORT,
  REMOTE_TAG_NAME_ERROR,
  REMOTE_VIEW_UNOPENABLE_ERROR,
} from "../../shared/remote-library-contracts";
import type {
  RemoteBulkEdit,
  RemoteBulkResult,
  RemoteEdit,
  RemoteOrganize,
  RemoteScope,
  RemoteTag,
  RemoteTagGroup,
  RemoteFolder,
  RemoteSave,
  RemoteSavesPage,
  RemoteServer,
} from "../../shared/remote-library-contracts";

const REQUEST_TIMEOUT_MS = 15_000;
const SEARCH_LIMIT = 100;

export type RemoteFailure =
  | "address"
  | "unreachable"
  | "not-pond"
  | "token"
  | "refused"
  | "response";

export class RemoteLibraryError extends Error {
  readonly kind: RemoteFailure;
  readonly code?: string;

  constructor(message: string, kind: RemoteFailure, code?: string) {
    super(message);
    this.name = "RemoteLibraryError";
    this.kind = kind;
    this.code = code;
  }
}

/**
 * Turns what someone typed into the server's origin and path.
 * A bare host gets `http://` and the server's default port; an address with a scheme keeps its own
 * port, so `https://pond.example.com` reaches a proxy on 443.
 */
export function normalizeServerAddress(input: string): string {
  const typed = input.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(typed);
  let url: URL;
  try {
    url = new URL(hasScheme ? typed : `http://${typed}`);
  } catch {
    throw new RemoteLibraryError(
      "Enter the server's address, such as 100.64.0.2 or https://pond.example.com.",
      "address",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RemoteLibraryError(
      "The server's address must start with http:// or https://.",
      "address",
    );
  }
  if (url.username || url.password) {
    throw new RemoteLibraryError(
      "Put the token in the Token field, not in the address.",
      "address",
    );
  }
  if (!hasScheme && !url.port) url.port = String(REMOTE_SERVER_DEFAULT_PORT);
  const path = url.pathname.replace(/\/+$/, "").replace(/\/api\/v2$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export interface RemoteLibraryClientOptions {
  /** An address from `normalizeServerAddress`. */
  address: string;
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface RemoteThumbnail {
  type: string;
  bytes: Uint8Array;
}

const SaveListSchema = z.array(ApiSaveSchema);
/** What a narrowed Save list says it was narrowed to. */
const NarrowedListSchema = z.object({
  folderId: z.string().optional(),
  tag: z.string().optional(),
});
const FolderListSchema = z.array(ApiFolderSchema);
const TagListSchema = z.array(ApiTagSchema);
const ViewListSchema = z.array(ApiViewSchema);
const TagGroupListSchema = z.array(
  z.object({ name: z.string(), tagNames: z.array(z.string()) }),
);

/** What the server's tag operations answer with: how many Saves and tags they changed. */
const AffectedSchema = z.object({ affected: z.number() });

/** What the server's preview of an operation answers with. */
const OperationPreviewSchema = z.object({
  token: z.string(),
  libraryId: z.string(),
});

/** The folder `folders.create` returns, which has no count yet. */
const CreatedFolderSchema = ApiFolderSchema.omit({ count: true });

/** One of the server's organizing operations and what to run it with. */
interface OperationRequest {
  operation: string;
  arguments: Record<string, JsonValue>;
}

/** The server operation and arguments for a change to the Library's folders, tags or tag groups. */
function organizeRequest(change: RemoteOrganize): OperationRequest {
  switch (change.kind) {
    case "folder.create":
      return {
        operation: "folders.create",
        arguments: {
          name: change.name,
          parentId: change.parentId,
          color: null,
        },
      };
    case "folder.rename":
      return {
        operation: "folders.rename",
        arguments: { id: change.id, name: change.name },
      };
    case "folder.delete":
      return {
        operation: "folders.delete",
        /** The window has no way to bring a folder's Saves back from Trash, so it never sends them there. */
        arguments: { id: change.id, trashContainedSaves: false },
      };
    case "folder.move":
      return {
        operation: "folders.move",
        arguments: {
          id: change.id,
          parentId: change.parentId,
          ...(change.beforeId === undefined
            ? null
            : { beforeId: change.beforeId }),
        },
      };
    case "tag.rename":
      return {
        operation: "tags.rename",
        arguments: { from: change.from, to: change.to },
      };
    case "tag.merge":
      return {
        operation: "tags.merge",
        arguments: { from: change.from, to: change.to },
      };
    case "tag.delete":
      return { operation: "tags.delete", arguments: { name: change.name } };
    case "tag.create":
      return { operation: "tags.create", arguments: { name: change.name } };
    case "tag.toGroup":
      return {
        operation: "tags.convertToGroup",
        arguments: { name: change.name },
      };
    case "group.merge":
      return {
        operation: "tagGroups.merge",
        arguments: { from: change.from, to: change.to },
      };
    case "group.create":
      return {
        operation: "tagGroups.create",
        arguments: { name: change.name, color: null },
      };
    case "group.rename":
      return {
        operation: "tagGroups.rename",
        arguments: { from: change.from, to: change.to },
      };
    case "group.delete":
      return {
        operation: "tagGroups.delete",
        arguments: { name: change.name },
      };
    case "group.add":
      return {
        operation: "tagGroups.addTags",
        arguments: { tags: [change.tag], group: change.group },
      };
    case "group.remove":
      return {
        operation: "tagGroups.removeTag",
        arguments: { tag: change.tag, group: change.group },
      };
    case "view.create":
      return {
        operation: "savedViews.create",
        arguments: {
          name: change.name,
          kind: "smart_folder",
          query:
            change.from.kind === "rules"
              ? ApiJsonSchema.parse(change.from.query)
              : {
                  combinator: "and",
                  rules: [
                    change.from.kind === "folder"
                      ? {
                          field: "folder",
                          operator: "some",
                          value: [change.from.id],
                        }
                      : {
                          field: "tags",
                          operator: "some",
                          value: [change.from.name],
                        },
                  ],
                },
        },
      };
    case "view.update":
      return {
        operation: "savedViews.setRules",
        arguments: { id: change.id, query: ApiJsonSchema.parse(change.query) },
      };
    case "view.rename":
      return {
        operation: "savedViews.rename",
        arguments: { id: change.id, name: change.name },
      };
    case "view.delete":
      return { operation: "savedViews.delete", arguments: { id: change.id } };
  }
}

/** A change the client won't send, with the reason for the dialog. */
function refuse(message: string) {
  return new RemoteLibraryError(message, "response");
}

/** A server from before it offered an operation says so in words the person can act on. */
async function withUpdateHint<Result>(
  request: () => Promise<Result>,
): Promise<Result> {
  try {
    return await request();
  } catch (error) {
    if (
      error instanceof RemoteLibraryError &&
      error.code === "operation_not_found"
    ) {
      throw new RemoteLibraryError(
        "This server can't make that change. Update Pond on the server.",
        "response",
        error.code,
      );
    }
    throw error;
  }
}

/** The route and body for an edit; the server checks the body against its own schema. */
function editRequest(libraryId: string, edit: RemoteEdit) {
  const one = { libraryId, ids: [edit.id] };
  switch (edit.kind) {
    case "folders":
      return {
        path: "/saves/folders",
        body: { ...one, add: edit.add, remove: edit.remove },
      };
    case "trash":
      return { path: "/saves/trash", body: one };
    case "restore":
      return { path: "/saves/restore", body: one };
    case "rating":
      return { path: "/saves/rating", body: { ...one, rating: edit.rating } };
    case "favorite":
      return {
        path: "/saves/favorite",
        body: { ...one, favorite: edit.favorite },
      };
    case "note":
      return {
        path: "/saves/note",
        body: { libraryId, id: edit.id, note: edit.note },
      };
    case "title":
      return {
        path: "/saves/title",
        body: { libraryId, id: edit.id, title: edit.title },
      };
  }
}
/** How the Library query narrows to a folder, a tag or one of the Library's fixed lists. */
function queryScope(
  scope: Exclude<RemoteScope, { kind: "view" }>,
): NonNullable<ApiLibraryQueryRequest["scope"]> {
  if (scope.kind === "folder") return { folderIds: [scope.id] };
  if (scope.kind === "tag") return { tag: scope.name };
  switch (scope.place) {
    case "inbox":
      return { inbox: "review" };
    case "uncategorized":
      return { uncategorized: true };
    case "untagged":
      return { untagged: true };
    case "trash":
      return { deletedOnly: true };
  }
}

/** The route and body for an edit to several Saves; the server checks the body against its own schema. */
function bulkRequest(libraryId: string, edit: RemoteBulkEdit) {
  const many = { libraryId, ids: edit.ids };
  switch (edit.kind) {
    case "tags":
      return {
        path: "/saves/tags",
        body: { ...many, add: edit.add, remove: edit.remove },
      };
    case "folders":
      return {
        path: "/saves/folders",
        body: { ...many, add: edit.add, remove: edit.remove },
      };
    case "trash":
      return { path: "/saves/trash", body: many };
    case "restore":
      return { path: "/saves/restore", body: many };
    case "rating":
      return { path: "/saves/rating", body: { ...many, rating: edit.rating } };
    case "favorite":
      return {
        path: "/saves/favorite",
        body: { ...many, favorite: edit.favorite },
      };
  }
}

const SaveListMetaSchema = z.object({ hasMore: z.boolean() });

function failureMessage(status: number, code: string | undefined): string {
  if (status === 401 || code === "unauthorized") {
    return "The server didn't accept that token. Copy it again from the server-token file on the server.";
  }
  if (code === "library_mismatch") {
    return "The server now serves a different Library. Disconnect, then connect again.";
  }
  if (code === "rate_limited" || status === 429) {
    return "The server refused too many wrong tokens. Wait a minute, then try again.";
  }
  return `The server answered with an error (${status}).`;
}

function failureKind(status: number, code: string | undefined): RemoteFailure {
  if (status === 401 || code === "unauthorized" || code === "rate_limited") {
    return "token";
  }
  if (status === 403) return "refused";
  return "response";
}

/** Talks to a Pond server's `/api/v2` from the main process, which sends no `Origin`, so the server's browser guard lets it through. */
export function createRemoteLibraryClient(options: RemoteLibraryClientOptions) {
  const fetcher = options.fetch ?? fetch;
  const base = `${options.address}/api/v2`;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const host = new URL(options.address).host;

  async function send(
    path: string,
    init: { method?: "GET" | "POST"; body?: object; auth?: boolean } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (init.auth !== false) headers.authorization = `Bearer ${options.token}`;
    if (init.body) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await fetcher(`${base}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body ? JSON.stringify(init.body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new RemoteLibraryError(
        `Pond couldn't reach ${host}. Check the address and that the server is running.`,
        "unreachable",
      );
    }
    if (response.ok) return response;
    const envelope = ApiErrorSchema.safeParse(
      await response.json().catch(() => null),
    );
    const error = ApiErrorBodySchema.safeParse(
      envelope.success ? envelope.data.error : null,
    );
    const code = error.success ? error.data.code : undefined;
    /** Forbidden and mismatch messages tell the person which server flag to add, so they're shown as sent. */
    const message =
      error.success &&
      response.status !== 401 &&
      code !== "rate_limited" &&
      code !== "library_mismatch"
        ? error.data.message
        : failureMessage(response.status, code);
    throw new RemoteLibraryError(
      message,
      failureKind(response.status, code),
      code,
    );
  }

  async function json<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    init?: Parameters<typeof send>[1],
  ) {
    const response = await send(path, init);
    const envelope = apiSuccessSchema(ApiJsonSchema).safeParse(
      await response.json().catch(() => null),
    );
    const parsed = envelope.success
      ? schema.safeParse(envelope.data.data)
      : null;
    if (!envelope.success || !parsed?.success) {
      throw new RemoteLibraryError(
        `${host} answered, but not the way a Pond server does.`,
        "not-pond",
      );
    }
    return { data: parsed.data, meta: envelope.data.meta };
  }

  async function info(): Promise<RemoteServer> {
    const app = await json("/app/info", ApiAppInfoSchema, { auth: false });
    const library = await json("/library/info", ApiLibraryInfoSchema);
    return {
      address: options.address,
      libraryName: library.data.name,
      libraryId: library.data.libraryId,
      version: app.data.version,
      saveCount: library.data.counts.active,
    };
  }

  async function list(
    offset: number,
    limit: number = REMOTE_LIBRARY_PAGE_SIZE,
  ): Promise<RemoteSavesPage> {
    const search = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    const { data, meta } = await json(`/saves/get?${search}`, SaveListSchema);
    const more = SaveListMetaSchema.safeParse(meta);
    return {
      saves: data,
      hasMore: more.success ? more.data.hasMore : data.length === limit,
    };
  }

  async function search(query: string): Promise<RemoteSavesPage> {
    const { data } = await json("/library/search", ApiSearchResultSchema, {
      method: "POST",
      body: { query, limit: SEARCH_LIMIT },
    });
    return { saves: data.saves, hasMore: false };
  }

  async function text(id: string): Promise<ApiSaveText> {
    const { data } = await json(
      `/saves/text?${new URLSearchParams({ id })}`,
      ApiSaveTextSchema,
    );
    return data;
  }

  /** Resolves `null` when the Save has no preview image. */
  async function thumbnail(
    id: string,
    size: ApiThumbnailSize,
  ): Promise<RemoteThumbnail | null> {
    let response: Response;
    try {
      response = await send(
        `/saves/thumb?${new URLSearchParams({ id, size })}`,
      );
    } catch (error) {
      if (
        error instanceof RemoteLibraryError &&
        (error.code === "no_thumbnail" || error.code === "save_not_found")
      ) {
        return null;
      }
      throw error;
    }
    const type = response.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) return null;
    return { type, bytes: new Uint8Array(await response.arrayBuffer()) };
  }

  async function enqueue(url: string) {
    const { data } = await json("/enqueue", ApiEnqueueResultSchema, {
      method: "POST",
      body: { url },
    });
    return { id: data.id, created: data.created };
  }

  /** A Save by id, trashed or not, or `save_not_found`. */
  async function save(id: string): Promise<RemoteSave> {
    const { data } = await json(
      `/saves/info?${new URLSearchParams({ id })}`,
      ApiSaveSchema,
    );
    return data;
  }

  /**
   * Adds and removes tags on one Save.
   * The request names the Library the window connected to, so a server restarted on another Library refuses it.
   */
  async function editTags(edit: {
    libraryId: string;
    id: string;
    add: ReadonlyArray<string>;
    remove: ReadonlyArray<string>;
  }): Promise<void> {
    await json("/saves/tags", ApiEditResultSchema, {
      method: "POST",
      body: {
        libraryId: edit.libraryId,
        ids: [edit.id],
        add: edit.add,
        remove: edit.remove,
      },
    });
  }

  /** Files, trashes, restores, rates, favorites, annotates or renames one Save in the Library the window connected to. */
  async function edit(libraryId: string, change: RemoteEdit): Promise<void> {
    const { path, body } = editRequest(libraryId, change);
    try {
      await json(path, ApiEditResultSchema, { method: "POST", body });
    } catch (error) {
      /** A server from before it could rename a Save has no such route, and answers with no Pond error. */
      if (
        change.kind === "title" &&
        error instanceof RemoteLibraryError &&
        error.kind === "response" &&
        error.code === undefined
      ) {
        throw new RemoteLibraryError(
          "This server can't rename a Save. Update Pond on the server.",
          "response",
        );
      }
      throw error;
    }
  }

  /**
   * Makes one edit to several Saves in the Library the window connected to, and says how many
   * changed.
   *
   * Trash and restore first read where each Save is, and act only on the ones the edit would
   * move. So `ids` names the Saves this edit moved, not ones another client had already put in
   * Trash, and a Save deleted for good is counted in `missing` instead of refusing the whole
   * restore. A Save moved by someone else between the read and the edit can still slip in.
   */
  async function editMany(
    libraryId: string,
    change: RemoteBulkEdit,
  ): Promise<RemoteBulkResult> {
    let ids = change.ids;
    let missing = 0;
    if (change.kind === "trash" || change.kind === "restore") {
      const { data: found } = await json("/saves/get", SaveListSchema, {
        method: "POST",
        body: {
          libraryId,
          ids: change.ids,
          includeDeleted: true,
          limit: change.ids.length,
        },
      });
      const inTrash = new Map(
        found.map((save) => [save.id, save.deletedAt !== null]),
      );
      missing = change.ids.filter((id) => !inTrash.has(id)).length;
      ids = change.ids.filter(
        (id) => inTrash.get(id) === (change.kind === "restore"),
      );
      if (ids.length === 0) return { changed: 0, ids: [], missing };
    }
    const { path, body } = bulkRequest(libraryId, { ...change, ids });
    const { data } = await json(path, ApiEditResultSchema, {
      method: "POST",
      body,
    });
    return { changed: data.changed, ids, missing };
  }

  async function folders(): Promise<Array<RemoteFolder>> {
    const { data } = await json("/library/folders", FolderListSchema);
    return data;
  }

  /**
   * Runs one of the server's organizing operations. The server previews it first, which checks
   * the arguments and names its Library; a server now on another Library is refused before anything runs.
   */
  async function operate<Schema extends z.ZodType>(
    libraryId: string,
    request: OperationRequest,
    schema: Schema,
  ) {
    const preview = await json("/operations/preview", OperationPreviewSchema, {
      method: "POST",
      body: request,
    });
    if (preview.data.libraryId !== libraryId) {
      throw new RemoteLibraryError(
        failureMessage(409, "library_mismatch"),
        "response",
        "library_mismatch",
      );
    }
    const { data } = await json("/operations/run", schema, {
      method: "POST",
      body: { ...request, token: preview.data.token },
    });
    return data;
  }

  /** Smart Folders and the groups that hold them. */
  async function allViews(): Promise<Array<ApiView>> {
    const { data } = await json("/library/views", ViewListSchema);
    return data;
  }

  async function views(): Promise<Array<ApiView>> {
    return (await allViews()).filter((view) => view.kind !== "group");
  }

  /** A Smart Folder inside a group also answers to the group's filter, as in the Library window. */
  async function viewRequest(
    id: string,
  ): Promise<Partial<ApiLibraryQueryRequest>> {
    const all = await allViews();
    const view = all.find((entry) => entry.id === id);
    if (!view) {
      throw new RemoteLibraryError(
        "That Smart Folder is no longer on the server.",
        "response",
      );
    }
    const queries: Array<ApiView["query"]> = [];
    const seen = new Set<string>();
    for (
      let entry: ApiView | undefined = view;
      entry && !seen.has(entry.id);
      entry = all.find((other) => other.id === entry?.parentId)
    ) {
      seen.add(entry.id);
      queries.push(entry.query);
    }
    return {
      query: { combinator: "and", rules: queries },
      sortKey: view.sortKey,
      sortDir: view.sortDir,
    };
  }

  /**
   * Runs a Library query. A Smart Folder the server stores but can't run, such as one with a filter
   * this version doesn't know, is said to be that, not shown as a server error.
   */
  async function queried(
    scope: RemoteScope,
    body: Partial<ApiLibraryQueryRequest>,
  ) {
    try {
      return await json("/library/query", ApiQueryPageSchema, {
        method: "POST",
        body,
      });
    } catch (error) {
      if (
        scope.kind === "view" &&
        error instanceof RemoteLibraryError &&
        error.kind === "response" &&
        error.code !== "library_mismatch"
      ) {
        throw new RemoteLibraryError(
          REMOTE_VIEW_UNOPENABLE_ERROR,
          "response",
          error.code,
        );
      }
      throw error;
    }
  }

  /** The Saves in a folder, with a tag or in a Smart Folder, refused if the server now serves another Library. */
  async function browse(
    libraryId: string,
    scope: RemoteScope,
  ): Promise<RemoteSavesPage> {
    if (scope.kind === "folder" || scope.kind === "tag") {
      /** The list route counts what the sidebar counts: Saves of any status, still fetching or failed included. */
      const { data: listed, meta } = await json("/saves/get", SaveListSchema, {
        method: "POST",
        body: {
          libraryId,
          limit: REMOTE_BROWSE_LIMIT,
          ...(scope.kind === "folder"
            ? { folderId: scope.id }
            : { tag: scope.name }),
        },
      });
      /**
       * A server that narrowed the list names the folder or tag in its answer. Looking at the
       * Saves instead could be fooled: an older server's first page may happen to sit in the folder.
       */
      const narrowedTo = NarrowedListSchema.safeParse(meta);
      const took =
        narrowedTo.success &&
        (scope.kind === "folder"
          ? narrowedTo.data.folderId === scope.id
          : narrowedTo.data.tag === scope.name);
      if (took) {
        return {
          saves: listed,
          hasMore: listed.length === REMOTE_BROWSE_LIMIT,
        };
      }
      /** A server from before the list took a folder or a tag answers with every Save, so it is asked the older way. */
    }
    const narrowed: Partial<ApiLibraryQueryRequest> =
      scope.kind === "view"
        ? await viewRequest(scope.id)
        : { scope: queryScope(scope) };
    const { data } = await queried(scope, {
      ...narrowed,
      libraryId,
      include: ["saves"],
      limit: REMOTE_BROWSE_LIMIT,
    });
    if (data.libraryId !== libraryId) {
      throw new RemoteLibraryError(
        "The server now serves a different Library.",
        "response",
        "library_mismatch",
      );
    }
    return { saves: data.saves ?? [], hasMore: data.nextCursor !== null };
  }

  async function tags(): Promise<Array<RemoteTag>> {
    const { data } = await json("/library/tags", TagListSchema);
    return data;
  }

  /** A server from before it offered tag groups has none to show. */
  async function tagGroups(libraryId: string): Promise<Array<RemoteTagGroup>> {
    try {
      return await operate(
        libraryId,
        { operation: "tagGroups.list", arguments: {} },
        TagGroupListSchema,
      );
    } catch (error) {
      if (
        error instanceof RemoteLibraryError &&
        error.code === "operation_not_found"
      ) {
        return [];
      }
      throw error;
    }
  }

  /**
   * Refuses a change the server would quietly turn into another one. The server merges on a rename
   * to a name in use, renames on a merge into a tag that doesn't exist, and answers a second
   * group or tag of the same name as if it made one.
   */
  async function refuseSurprise(
    libraryId: string,
    change: RemoteOrganize,
  ): Promise<void> {
    if (change.kind === "group.create" || change.kind === "tag.toGroup") {
      /** The server would also turn a name no tag has into an empty group. */
      if (change.kind === "tag.toGroup") {
        const wanted = tagKey(change.name);
        if (!(await tags()).some((tag) => tagKey(tag.name) === wanted)) {
          throw refuse("No tag has that name. Choose one from the list.");
        }
      }
      const wanted = change.name.trim().toLowerCase();
      const groups = await tagGroups(libraryId);
      if (groups.some((group) => group.name.trim().toLowerCase() === wanted)) {
        throw refuse("A tag group with that name already exists.");
      }
      return;
    }
    if (change.kind === "view.update") {
      /** This window lists no groups, so a group's id here is not one the person chose; the server would change its rules all the same. */
      const view = (await allViews()).find((entry) => entry.id === change.id);
      if (!view) throw refuse("That Smart Folder is no longer on the server.");
      if (view.kind === "group") {
        throw refuse("Pond can't change a group's rules from here.");
      }
      return;
    }
    if (change.kind === "tag.create") {
      /** The server answers a tag it already has as if it made one. */
      const wanted = labelKey(change.name);
      if (!wanted) throw refuse(REMOTE_TAG_NAME_ERROR);
      if ((await tags()).some((tag) => tagKey(tag.name) === wanted)) {
        throw refuse("A tag with that name already exists.");
      }
      return;
    }
    if (change.kind !== "tag.rename" && change.kind !== "tag.merge") return;
    const target = labelKey(change.to);
    if (!target) throw refuse(REMOTE_TAG_NAME_ERROR);
    const sources = new Set(
      (change.kind === "tag.merge" ? change.from : [change.from]).map(tagKey),
    );
    const taken = (await tags()).some((tag) => tagKey(tag.name) === target);
    if (change.kind === "tag.merge") {
      if (sources.has(target)) {
        throw refuse("Choose a different tag to merge into.");
      }
      if (!taken)
        throw refuse("No tag has that name. Choose one from the list.");
      return;
    }
    if (taken && !sources.has(target)) {
      throw refuse("A tag with that name already exists. Merge them instead.");
    }
  }

  /**
   * Changes a folder, tag or tag group in the Library the window connected to.
   * `affected` is how many records the server says it changed, when it says.
   */
  async function organize(
    libraryId: string,
    change: RemoteOrganize,
  ): Promise<{ affected: number | null }> {
    await refuseSurprise(libraryId, change);
    const answer = await withUpdateHint(() =>
      operate(libraryId, organizeRequest(change), ApiJsonSchema),
    );
    const counted = AffectedSchema.safeParse(answer);
    return { affected: counted.success ? counted.data.affected : null };
  }

  /** Creates a folder at the top level of the Library the window connected to. */
  async function createFolder(
    libraryId: string,
    name: string,
  ): Promise<RemoteFolder> {
    const created = await withUpdateHint(() =>
      operate(
        libraryId,
        {
          operation: "folders.create",
          arguments: { name, parentId: null, color: null },
        },
        CreatedFolderSchema,
      ),
    );
    return { ...created, count: 0 };
  }

  return {
    createFolder,
    organize,
    editMany,
    tags,
    tagGroups,
    browse,
    views,
    info,
    list,
    search,
    text,
    thumbnail,
    enqueue,
    save,
    editTags,
    edit,
    folders,
  };
}

export type RemoteLibraryClient = ReturnType<typeof createRemoteLibraryClient>;
