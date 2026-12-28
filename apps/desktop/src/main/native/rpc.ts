import type { ApiOperationRequest } from "@pond/schema/api";
import type { ExtensionSettings } from "@pond/schema/browser-extension";
import type { CaptureReceipt, CaptureWebDraft } from "@pond/schema/capture";
import type { Source } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { nativeRequestSchema } from "@pond/schema/native";
import type {
  NativeRequest,
  NativeOperationRun,
  NativeResponse,
  SaveLookup,
} from "@pond/schema/native";
import type {
  SavedPostsPage,
  SavedPostsPageResult,
} from "@pond/schema/saved-posts";
import type {
  BrowserAgent,
  ExtensionCookie,
  SessionImportResponse,
  SessionRefreshResponse,
} from "@pond/schema/session";
import log from "electron-log/main.js";
import { AppNavigationSchema } from "../../shared/app-navigation";
import type { AppNavigation } from "../../shared/app-navigation";
import { RememberInputSchema } from "../core/memory/memory-writer";
import type {
  RememberInput,
  RememberResult,
} from "../core/memory/memory-writer";
import { UnsupportedError } from "../core/pipeline/extractors/errors";
import { PondError } from "../lib/pond-error";
import type { LibraryInfo } from "../ops/library";

export interface EnqueueOpts {
  trigger?: string;
  cookies?: Array<ExtensionCookie>;
}

export interface EnqueueResult {
  id: string;
  created: boolean;
  reseeded?: boolean;
  restored?: boolean;
}

export interface NativeFolder {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
}

export interface NativeTag {
  name: string;
  starred: boolean;
  usageCount: number;
  lastUsedAt: number | null;
}

export interface NativeFish {
  id: string;
  name: string;
}

export interface NativePorts {
  capture?: (
    draft: CaptureWebDraft,
    cookies?: Array<ExtensionCookie>,
    fishId?: string,
  ) => Promise<CaptureReceipt>;
  captureStatus?: (id: string) => Promise<CaptureReceipt>;
  enqueue: (url: string, opts: EnqueueOpts) => Promise<EnqueueResult>;
  saveLookup?: (url: string) => Promise<SaveLookup>;
  libraryInfo: () => Promise<LibraryInfo>;
  foldersList?: () => Promise<Array<NativeFolder>>;
  tagsList?: () => Promise<Array<NativeTag>>;
  fishList?: () => Promise<Array<NativeFish>>;
  extensionSettings?: () => Promise<ExtensionSettings>;
  sessionPending: () => { source: Source } | null;
  sessionImport: (
    source: Source,
    cookies: Array<ExtensionCookie>,
    browser?: BrowserAgent,
  ) => Promise<SessionImportResponse>;
  sessionRefresh?: (
    source: Source,
    cookies: Array<ExtensionCookie>,
    browser?: BrowserAgent,
  ) => Promise<SessionRefreshResponse>;
  savedPostsPage?: (page: SavedPostsPage) => Promise<SavedPostsPageResult>;
  importSharedFiles?: (paths: Array<string>) => Promise<{ ids: Array<string> }>;
  navigate?: (target: AppNavigation) => Promise<void>;
  /** Writes memory for a `Pond --mcp` server, checking the person's setting first. */
  rememberMemory?: (input: RememberInput) => Promise<RememberResult>;
  operations?: OperationPorts;
  appVersion: () => string;
}

let lastContactAt: number | null = null;

/** The MCP server navigates, writes memory and runs operations, and the share extension imports files, over this socket too; neither is a browser extension. */
const NOT_THE_EXTENSION: ReadonlySet<string> = new Set([
  "app.navigate",
  "memory.remember",
  "operations.list",
  "operations.saveFile",
  "operations.preview",
  "operations.run",
  "files.import",
]);

/** When any browser extension last reached Pond, so Connect can tell a silent extension from a slow sign-in and Settings can say whether it is connected. */
export function lastNativeContactAt(): number | null {
  return lastContactAt;
}

export interface OperationPorts {
  saveFile: (libraryId: string, filePath: string) => Promise<JsonValue>;
  list: () => Promise<JsonValue>;
  preview: (request: ApiOperationRequest) => Promise<JsonValue>;
  run: (request: NativeOperationRun) => Promise<JsonValue>;
}

/** An operation's own failure, such as a stale preview, so the MCP server can report it instead of treating Pond as broken. */
export type OperationOutcome =
  | { ok: true; data: JsonValue }
  | { ok: false; reason: string; error: string };

async function operationOutcome(
  req: Extract<
    NativeRequest,
    {
      type:
        | "operations.saveFile"
        | "operations.list"
        | "operations.preview"
        | "operations.run";
    }
  >,
  ports: OperationPorts,
): Promise<OperationOutcome> {
  try {
    if (req.type === "operations.saveFile")
      return {
        ok: true,
        data: await ports.saveFile(req.libraryId, req.filePath),
      };
    if (req.type === "operations.list") {
      return { ok: true, data: await ports.list() };
    }
    if (req.type === "operations.preview") {
      return { ok: true, data: await ports.preview(req.request) };
    }
    return { ok: true, data: await ports.run(req.request) };
  } catch (error) {
    if (error instanceof PondError) {
      return { ok: false, reason: error.code, error: error.message };
    }
    throw error;
  }
}

export async function dispatchNative(
  raw: JsonValue,
  ports: NativePorts,
): Promise<NativeResponse> {
  const parsed = nativeRequestSchema.safeParse(raw);
  if (!NOT_THE_EXTENSION.has(parsed.data?.type ?? "")) {
    lastContactAt = Date.now();
  }
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  const req = parsed.data;
  try {
    switch (req.type) {
      case "capture.accept":
        if (!ports.capture) return { ok: false, error: "capture_unavailable" };
        return {
          ok: true,
          data: await ports.capture(req.draft, req.cookies, req.fishId),
        };
      case "capture.queue":
        if (!ports.capture) return { ok: false, error: "capture_unavailable" };
        return { ok: true, data: await ports.capture(req.draft) };
      case "capture.status":
        if (!ports.captureStatus) {
          return { ok: false, error: "capture_unavailable" };
        }
        return { ok: true, data: await ports.captureStatus(req.id) };
      case "hello":
        return {
          ok: true,
          data: { app: "pond", version: ports.appVersion() },
        };
      case "library.info":
        return { ok: true, data: await ports.libraryInfo() };
      case "folders.list":
        if (!ports.foldersList) {
          return { ok: false, error: "folders_unavailable" };
        }
        return { ok: true, data: await ports.foldersList() };
      case "tags.list":
        if (!ports.tagsList) return { ok: false, error: "tags_unavailable" };
        return { ok: true, data: await ports.tagsList() };
      case "fish.list":
        if (!ports.fishList) return { ok: false, error: "fish_unavailable" };
        return { ok: true, data: await ports.fishList() };
      case "saves.lookup":
        if (!ports.saveLookup)
          return { ok: false, error: "lookup_unavailable" };
        return { ok: true, data: await ports.saveLookup(req.url) };
      case "extension.settings":
        if (!ports.extensionSettings) {
          return { ok: false, error: "settings_unavailable" };
        }
        return { ok: true, data: await ports.extensionSettings() };
      case "session.pending":
        return { ok: true, data: ports.sessionPending() };
      case "enqueue": {
        const opts: EnqueueOpts = {};
        if (req.trigger) opts.trigger = req.trigger;
        if (req.cookies && req.cookies.length > 0) opts.cookies = req.cookies;
        return { ok: true, data: await ports.enqueue(req.url, opts) };
      }
      case "session.import": {
        const data = await ports.sessionImport(
          req.source,
          req.cookies,
          req.browser,
        );
        return { ok: true, data };
      }
      case "session.refresh": {
        if (!ports.sessionRefresh) {
          return { ok: false, error: "session_refresh_unavailable" };
        }
        const data = await ports.sessionRefresh(
          req.source,
          req.cookies,
          req.browser,
        );
        return { ok: true, data };
      }
      case "saved-posts.page": {
        if (!ports.savedPostsPage) {
          return { ok: false, error: "saved_posts_unavailable" };
        }
        const { type: _type, ...page } = req;
        return { ok: true, data: await ports.savedPostsPage(page) };
      }
      case "app.navigate": {
        if (!ports.navigate) {
          return { ok: false, error: "navigate_unavailable" };
        }
        const target = AppNavigationSchema.safeParse(req.target);
        if (!target.success) {
          return { ok: false, error: "invalid" };
        }
        await ports.navigate(target.data);
        return { ok: true, data: null };
      }
      case "memory.remember": {
        if (!ports.rememberMemory) {
          return { ok: false, error: "memory_unavailable" };
        }
        const input = RememberInputSchema.safeParse(req.input);
        /** A bad write is the writer's answer, not a malformed request, so the MCP server doesn't retry it on disk. */
        if (!input.success) {
          const error =
            input.error.issues[0]?.message ?? "That memory isn't valid.";
          return { ok: true, data: { ok: false, error } };
        }
        return { ok: true, data: await ports.rememberMemory(input.data) };
      }
      case "operations.saveFile":
      case "operations.list":
      case "operations.preview":
      case "operations.run": {
        if (!ports.operations) {
          return { ok: false, error: "operations_unavailable" };
        }
        return {
          ok: true,
          data: await operationOutcome(req, ports.operations),
        };
      }
      case "files.import": {
        if (!ports.importSharedFiles) {
          return { ok: false, error: "files_unavailable" };
        }
        try {
          return { ok: true, data: await ports.importSharedFiles(req.paths) };
        } catch (error) {
          if (error instanceof Error && error.message === "no_files") {
            return { ok: false, error: "no_files" };
          }
          throw error;
        }
      }
    }
  } catch (error) {
    if (error instanceof UnsupportedError) {
      return { ok: false, error: "unsupported_url" };
    }
    log.error("[pond native] dispatch failed", req.type, error);
    return { ok: false, error: "internal" };
  }
}
