import type { ApiSaveText } from "@pond/schema/api";
import log from "electron-log/main.js";
import type { OkFailure, OkResult } from "../../shared/query-contracts-shared";
import { REMOTE_GROUPS_FRESH_MS } from "../../shared/remote-library-contracts";
import type {
  RemoteConnectInput,
  RemoteEdit,
  RemoteBulkEdit,
  RemoteBulkResult,
  RemoteOrganize,
  RemoteScope,
  RemoteView,
  RemoteTag,
  RemoteTagGroup,
  RemoteEditTags,
  RemoteFolder,
  RemoteLibraryState,
  RemoteSave,
  RemoteSavesPage,
  RemoteServer,
} from "../../shared/remote-library-contracts";
import {
  createRemoteLibraryClient,
  normalizeServerAddress,
  RemoteLibraryError,
} from "./client";
import type { RemoteLibraryClient, RemoteLibraryClientOptions } from "./client";
import type { ServerStore } from "./connection";

interface RemoteSessionOptions {
  store: ServerStore;
  createClient?: (options: RemoteLibraryClientOptions) => RemoteLibraryClient;
}

const NOT_CONNECTED = "Connect to a server first.";

function failure(cause: unknown) {
  if (cause instanceof RemoteLibraryError) {
    return { ok: false, error: cause.message } satisfies OkFailure;
  }
  log.warn("[pond remote] request failed", cause);
  return {
    ok: false,
    error: "Something went wrong talking to the server.",
  } satisfies OkFailure;
}

/** A link typed without a scheme, such as `example.com/post`, is read as https. */
export function linkToSave(input: string): string | null {
  const typed = input.trim();
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(typed)
    ? typed
    : `https://${typed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Reads a Save back after an edit. A failure here must not report the edit as failed, since the server applied it. */
async function reread(
  remote: RemoteLibraryClient,
  id: string,
): Promise<RemoteSave | null> {
  try {
    return await remote.save(id);
  } catch (error) {
    if (!(error instanceof RemoteLibraryError)) {
      log.warn("[pond remote] reading a Save back failed", error);
    }
    return null;
  }
}

/** The one server this app is connected to, shared by every Remote Library window. */
export function createRemoteSession({
  store,
  createClient = createRemoteLibraryClient,
}: RemoteSessionOptions) {
  let client: RemoteLibraryClient | null = null;
  let server: RemoteServer | null = null;
  /**
   * The tag groups as last read. Reading them takes two requests, and they change far less often
   * than tags, so the window's refresh reuses them for a while. A change made here reads them again.
   */
  let groupsRead: {
    from: RemoteLibraryClient;
    at: number;
    groups: Array<RemoteTagGroup>;
  } | null = null;

  async function run<Data extends object>(
    request: (client: RemoteLibraryClient) => Promise<Data>,
  ): Promise<OkResult<Data>> {
    if (!client) return { ok: false, error: NOT_CONNECTED };
    try {
      return { ok: true, ...(await request(client)) };
    } catch (error) {
      return failure(error);
    }
  }

  async function state(): Promise<RemoteLibraryState> {
    if (client && server) return { status: "connected", server };
    const stored = await store.read();
    if (!stored) return { status: "disconnected" };
    const next = createClient(stored);
    try {
      server = await next.info();
      client = next;
      return { status: "connected", server };
    } catch (error) {
      return {
        status: "unreachable",
        address: stored.address,
        message: failure(error).error,
      };
    }
  }

  async function connect(
    input: RemoteConnectInput,
  ): Promise<OkResult<{ server: RemoteServer }>> {
    let address: string;
    try {
      address = normalizeServerAddress(input.address);
    } catch (error) {
      return failure(error);
    }
    const next = createClient({ address, token: input.token });
    try {
      const reached = await next.info();
      await store.write({ address, token: input.token });
      client = next;
      server = reached;
      return { ok: true, server: reached };
    } catch (error) {
      return failure(error);
    }
  }

  async function disconnect(): Promise<void> {
    client = null;
    server = null;
    await store.forget();
  }

  function list(
    offset: number,
    limit?: number,
  ): Promise<OkResult<RemoteSavesPage>> {
    return run((remote) => remote.list(offset, limit));
  }

  function search(query: string): Promise<OkResult<RemoteSavesPage>> {
    return run((remote) => remote.search(query));
  }

  function text(id: string): Promise<OkResult<{ text: ApiSaveText }>> {
    return run(async (remote) => ({ text: await remote.text(id) }));
  }

  async function thumbnail(id: string): Promise<string | null> {
    if (!client) return null;
    try {
      const image = await client.thumbnail(id, "small");
      if (!image) return null;
      return `data:${image.type};base64,${Buffer.from(image.bytes).toString("base64")}`;
    } catch (error) {
      if (!(error instanceof RemoteLibraryError)) {
        log.warn("[pond remote] thumbnail failed", error);
      }
      return null;
    }
  }

  async function save(
    input: string,
  ): Promise<OkResult<{ id: string; created: boolean }>> {
    const url = linkToSave(input);
    if (!url) {
      return {
        ok: false,
        error: "Enter a web link, such as example.com/post.",
      };
    }
    return run((remote) => remote.enqueue(url));
  }

  function editTags(
    input: RemoteEditTags,
  ): Promise<OkResult<{ save: RemoteSave | null }>> {
    const libraryId = server?.libraryId;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      await remote.editTags({ libraryId, ...input });
      return { save: await reread(remote, input.id) };
    });
  }

  function edit(
    input: RemoteEdit,
  ): Promise<OkResult<{ save: RemoteSave | null }>> {
    const libraryId = server?.libraryId;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      await remote.edit(libraryId, input);
      return { save: await reread(remote, input.id) };
    });
  }

  function editMany(
    input: RemoteBulkEdit,
  ): Promise<OkResult<RemoteBulkResult>> {
    const libraryId = server?.libraryId;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      return remote.editMany(libraryId, input);
    });
  }

  function folders(): Promise<OkResult<{ folders: Array<RemoteFolder> }>> {
    return run(async (remote) => ({ folders: await remote.folders() }));
  }

  function createFolder(
    name: string,
  ): Promise<OkResult<{ folder: RemoteFolder }>> {
    const libraryId = server?.libraryId;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      return { folder: await remote.createFolder(libraryId, name) };
    });
  }

  function browse(scope: RemoteScope): Promise<OkResult<RemoteSavesPage>> {
    const libraryId = server?.libraryId;
    return run((remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      return remote.browse(libraryId, scope);
    });
  }

  function views(): Promise<OkResult<{ views: Array<RemoteView> }>> {
    return run(async (remote) => ({
      views: (await remote.views()).map((view) => ({
        id: view.id,
        name: view.name,
        query: view.query,
        grouped: view.parentId !== null,
      })),
    }));
  }

  function tags(): Promise<
    OkResult<{ tags: Array<RemoteTag>; groups: Array<RemoteTagGroup> }>
  > {
    const libraryId = server?.libraryId;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      const fresh =
        groupsRead?.from === remote &&
        Date.now() - groupsRead.at < REMOTE_GROUPS_FRESH_MS;
      const [all, groups] = await Promise.all([
        remote.tags(),
        fresh && groupsRead ? groupsRead.groups : remote.tagGroups(libraryId),
      ]);
      if (!fresh) groupsRead = { from: remote, at: Date.now(), groups };
      return { tags: all, groups };
    });
  }

  function organize(
    input: RemoteOrganize,
  ): Promise<OkResult<{ affected: number | null }>> {
    const libraryId = server?.libraryId;
    /** Whatever happens to the change, the groups are read again next time. */
    groupsRead = null;
    return run(async (remote) => {
      if (!libraryId) throw new RemoteLibraryError(NOT_CONNECTED, "response");
      return await remote.organize(libraryId, input);
    });
  }

  return {
    state,
    connect,
    disconnect,
    list,
    search,
    text,
    thumbnail,
    save,
    editTags,
    edit,
    folders,
    createFolder,
    organize,
    editMany,
    tags,
    browse,
    views,
  };
}
