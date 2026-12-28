import type { ApiTokenInfo } from "@pond/schema/api";
import type {
  AgentChat,
  AgentMessage,
  ImageDownloadSettings,
  MediaType,
  Source,
  SourceOverrides,
  VideoDownloadSettings,
  WatchedAccount,
  WatchedFolder,
} from "@pond/schema/db";
import type { SyncRunEvent } from "@pond/schema/events";
import { z } from "zod";
import type {
  AssistantChange,
  AssistantFileAttachment,
  AssistantProvider,
  AssistantSendResult,
  AssistantSource,
} from "./assistant";
import type { LibraryMarkSource } from "./library-mark";
import type { McpClientStatus } from "./mcp-hosts";
import type { ProviderModelsResult } from "./provider-models";
import type {
  CancellableResult,
  OkFailure,
  OkResult,
  ReasonFailure,
  ReasonResult,
} from "./query-contracts-shared";
import type { RemoteFolderProblem } from "./remote-folder-link";
import type {
  DuplicateStorageResult,
  LargestFilesResult,
  LargestSavesResult,
  StorageAttributionResult,
} from "./storage-insights";
import type { UpdateNotice, UpdateOutcome } from "./update-notice";

export const MediaUnderstandInputSchema = z.strictObject({
  saveId: z.string().min(1),
  task: z.enum(["caption", "ocr"]),
});

export type MediaUnderstandInput = z.infer<typeof MediaUnderstandInputSchema>;

export type MediaUnderstandFailureReason =
  | "not_found"
  | "no_files"
  | "out_of_range"
  | "missing"
  | "auxiliary_file"
  | "unsafe_path"
  | "unsupported_media"
  | "too_large"
  | "read_failed"
  | "model_unavailable"
  | "model_not_vision"
  | "invalid_input"
  | "aborted"
  | "timeout"
  | "generation_failed"
  | "empty_output"
  | "model_chatter"
  | "output_too_long"
  | "internal_error";

export type MediaUnderstandOperationalMetric = {
  modelId: string;
  task: MediaUnderstandInput["task"];
  temperature: "cold" | "warm";
  durationMs: number;
  imageBytes: number;
  outcome: "ok" | MediaUnderstandFailureReason;
  fallbackUsed: boolean;
};

export type MediaUnderstandResult =
  | { ok: true; text: string; model: string }
  | {
      ok: false;
      reason: MediaUnderstandFailureReason;
      operation?: MediaUnderstandOperationalMetric;
    };

export type LibraryLocationFailure =
  | "cancelled"
  | "invalid_image"
  | "missing"
  | "no_path"
  | "no_library"
  | "same_path"
  | "nested_path"
  | "destination_exists"
  | "inside_user_data"
  | "not_writable"
  | "not_a_directory"
  | "unknown_error";

export type LibraryLocationResult<Data = Record<never, never>> =
  | ReasonResult<LibraryLocationFailure, Data>
  | OkFailure;

type PathResult<Data = Record<never, never>> = LibraryLocationResult<
  { path: string } & Data
>;

interface DownloadSettingsResult {
  videoDownload: VideoDownloadSettings;
  imageDownload: ImageDownloadSettings;
  videoDownloadSources: SourceOverrides<VideoDownloadSettings>;
  imageDownloadSources: SourceOverrides<ImageDownloadSettings>;
}

interface RetrievalSave {
  id: string;
  title: string | null;
  url: string;
  author: string | null;
  source: Source;
  notes: string | null;
  description: string | null;
}
interface RetrievalHit extends RetrievalSave {
  mediaType: MediaType | null;
  savedAt: Date;
  score: number;
  channels: Array<"fts" | "excerpt" | "text" | "media" | "recent">;
}
interface SyncRun {
  id: number;
  ts: number;
  source: Source;
  accountId: string | null;
  trigger: string;
  outcome: SyncRunEvent["outcome"];
  durationMs: number;
  harvest: SyncRunEvent["harvest"];
  enqueue: SyncRunEvent["enqueue"];
  error: SyncRunEvent["error"];
  watchdogTripped: boolean;
}
interface WatchTarget {
  kind: WatchedAccount["kind"];
  handle: string;
  display: string;
}
interface AttachmentIdentity {
  id: string;
  title: string | null;
  url: string;
  author: string | null;
  source: Source;
}
type Attachment = AttachmentIdentity &
  (
    | {
        field: "description" | "notes" | "caption" | "ocr" | "transcript";
        text: string;
        offset: number;
        length: number;
        total: number;
      }
    | {
        description: string;
        descriptionTokens: number;
        notes: string;
        notesTokens: number;
        caption: string;
        captionTokens: number;
        ocr: string;
        ocrTokens: number;
        transcript: string;
        transcriptTokens: number;
        rating: number | null;
        tags: Array<string>;
        folderIds: Array<string>;
        mediaType: MediaType | null;
        width: number | null;
        height: number | null;
      }
  );

export interface SystemQueryResults {
  "watches.list": { watches: Array<WatchedAccount & { syncing: boolean }> };
  "watches.resolve": { ok: false } | { ok: true; target: WatchTarget };
  "watches.add":
    | { ok: false; reason: string }
    | { ok: true; watch: WatchedAccount };
  "watches.setLabel": OkResult<{ watch: WatchedAccount }>;
  "watches.remove": OkResult;
  "agent.keys": Array<{
    provider: AssistantProvider;
    hasKey: boolean;
    masked: string | null;
    enabled: boolean;
  }>;
  "agent.removeKey": OkResult;
  "agent.setKeyEnabled": OkResult;
  "agent.verifyKey": OkResult;
  "agent.listModels": ProviderModelsResult;
  "agent.listAvailableModels": {
    providers: Array<ProviderModelsResult & { provider: AssistantProvider }>;
  };
  "agent.chats": Array<
    Omit<AgentChat, "canonicalTranscript"> & {
      fishId: string;
    }
  >;
  "agent.messages": Array<AgentMessage>;
  "agent.newChat": Omit<AgentChat, "canonicalTranscript"> & { fishId: string };
  "agent.startMemorySetup": Omit<AgentChat, "canonicalTranscript"> & {
    fishId: string;
  };
  "agent.deleteChat": OkResult;
  "agent.renameChat": OkResult;
  "agent.exportChat": CancellableResult;
  "agent.send": AssistantSendResult;
  "agent.regenerate":
    | {
        ok: true;
        content: string;
        attachments: Array<AssistantSource>;
        files: Array<AssistantFileAttachment>;
        replyToQuestion?: string;
      }
    | { ok: false; error: string };
  "agent.stop": OkResult;
  "agent.searchSaves": { saves: Array<RetrievalSave> };
  "agent.attachments": Array<Attachment>;
  "agent.pickAttachments":
    | { ok: true; files: Array<AssistantFileAttachment> }
    | { ok: false; files: []; error: string };
  "agent.review": { changes: Array<AssistantChange> };
  "agent.mcpSnippet": {
    command: string;
    args: Array<string>;
    json: string;
    app: string;
  };
  "agent.mcpClients": { clients: Array<McpClientStatus> };
  "agent.openMcpInstall": OkResult;
  "saves.understandMedia": MediaUnderstandResult;
  "saves.retrieve": { hits: Array<RetrievalHit>; saves: Array<RetrievalSave> };
  "sync.history": { runs: Array<SyncRun> };
  "sync.recent": { runs: Array<SyncRun> };
  "sync.runs": { runs: Array<SyncRun> };
  "sync.stats": {
    itemsSynced: number;
    itemsSyncedPrev: number;
    newToday: number;
    runsToday: number;
    runs: number;
    successRate: number;
    successRatePrev: number;
    avgRunMs: number;
    avgRunMsPrev: number;
    failed: number;
    recovered: number;
    lastRunAt: number | null;
  };
  "settings.get": DownloadSettingsResult & {
    id: string;
    libraryRoot: string | null;
    updatedAt: Date;
  };
  "settings.setVideoDownload": OkResult<DownloadSettingsResult>;
  "settings.setImageDownload": OkResult<DownloadSettingsResult>;
  "settings.setSourceDownloadsCustom": OkResult<DownloadSettingsResult>;
  "settings.ingestToken": { token: string | null };
  "settings.rotateIngestToken": { token: string };
  "apiTokens.list": { tokens: Array<ApiTokenInfo> };
  "apiTokens.create": { token: string; info: ApiTokenInfo };
  "apiTokens.revoke": { ok: boolean };
  "settings.getOnboarded": { onboarded: boolean };
  "settings.setOnboarded": OkResult;
  "autoImport.status": {
    folders: Array<
      WatchedFolder & {
        history: Array<{
          at: number;
          name: string;
          mode: "copy" | "move";
          ok: boolean;
          id?: string;
          folderId?: string;
        }>;
        /** When an album or folder from a link was last read, once it has been. */
        checkedAt?: number;
        problem?: RemoteFolderProblem;
      }
    >;
    /** Whether this build of Pond can sign in to Google, which a Drive folder needs. */
    googleDrive?: boolean;
  };
  "autoImport.set": ReasonResult<"missing">;
  "autoImport.remove": ReasonResult<"missing">;
  "autoImport.pickFolder": ReasonResult<
    "cancelled" | "missing" | "watched" | "inside" | "contains" | "library",
    { id: string; path: string }
  >;
  "autoImport.reveal": ReasonResult<"missing">;
  "autoImport.addLink": ReasonResult<
    | "invalid"
    | "watched"
    /** This build of Pond has no Google sign-in. */
    | "unavailable"
    /** Google sign-in was closed or refused. */
    | "sign-in"
    /** The dialog was closed while the link was being added. */
    | "cancelled"
    | RemoteFolderProblem,
    { id: string; path: string }
  >;
  "autoImport.cancelLink": OkResult;
  "autoImport.signIn": ReasonResult<"unavailable" | "sign-in">;
  "library.info": {
    path: string;
    name: string;
    icon: string | null;
    mark: LibraryMarkSource | null;
    accent: string | null;
  };
  "library.rescan": {
    updated: number;
    total: number;
    missingFiles: Array<{ id: string; title: string | null }>;
  };
  "library.openInFinder": OkResult;
  "library.exportDebugReport": CancellableResult<{ path: string }>;
  "library.verifyIntegrity": OkResult<{
    orphans?: Array<string>;
    missing?: Array<string>;
    errors?: Record<string, string>;
    totalIndexed?: number;
    totalOnDisk?: number;
  }>;
  "library.createAt": PathResult;
  "library.pickExisting": PathResult;
  "library.pickFolder": PathResult;
  "library.switchTo": PathResult<{ mode?: "adopt" | "copy" }>;
  "library.move": PathResult<{
    sourceRemoved?: boolean;
    cleanupPath?: string;
  }>;
  "library.backupTo": PathResult<{ copied?: number }>;
  "reset.preferences": OkResult;
  "reset.clearVideoCache": OkResult<{ removed: number; freedBytes: number }>;
  "reset.clearThumbnails": OkResult<{ removed: number; freedBytes: number }>;
  "reset.clearWebCache": OkResult<{ removed: number; freedBytes: number }>;
  "reset.factory": OkResult;
  "storage.largestSaves": LargestSavesResult;
  "storage.largestFiles": LargestFilesResult;
  "storage.attribution": StorageAttributionResult;
  "storage.duplicates": DuplicateStorageResult;
  "storage.snapshot": {
    pondBytes: number;
    breakdown: {
      items: number;
      videoCache: number;
      thumbs: number;
      meta: number;
      db: number;
      other: number;
    };
    deviceTotalBytes: number;
    deviceFreeBytes: number;
    deviceUsedByOthersBytes: number;
    libraryRoot: string;
    computedAt: string;
  };
  "storage.webCache": { bytes: number };
  "storage.applyGuardPrefs": OkResult;
  "storage.guardState": {
    state: "ok" | "warn" | "exceeded";
    pondBytes: number;
    capBytes: number | null;
    warnBytes: number | null;
    action: "warn" | "pauseSync" | "pauseVideo";
    appliedAt: string;
  };
  "api.restart": OkResult<{ port?: number }>;
  /** Whether the Local API is listening, or why it couldn't start. */
  "api.status":
    | { running: true; port: number; host: string }
    | { running: false; error: string | null };
  "updates.applyPrefs": OkResult;
  "updates.currentNotice": UpdateNotice | null;
  "updates.lastInstall": UpdateOutcome | null;
  "updates.checkNow":
    | OkResult<{ version?: string }>
    | ReasonFailure<"dev_build">;
  "updates.download": OkResult | ReasonFailure<"dev_build">;
  "updates.install": OkResult | ReasonFailure<"dev_build">;
  "quickCapture.applyPrefs": OkResult;
  "window.applyPrefs": OkResult;
  "system.applyPrefs": OkResult<{ restartRequired?: boolean }>;
}
