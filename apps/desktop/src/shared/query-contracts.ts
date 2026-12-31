import type { ApiTokenScope } from "@pond/schema/api";
import type {
  Folder,
  ImageDownloadSettings,
  MediaType,
  Op,
  Prefs,
  SavedView,
  Source,
  Tag,
  VideoDownloadSettings,
} from "@pond/schema/db";
import type { Query } from "@pond/schema/filters/types";
import type { FolderTemplate } from "@pond/schema/folder-templates";
import type { ExternalSource } from "@pond/schema/sources";
import type { z } from "zod";
import type {
  AccountQueryInputs,
  AccountQueryResults,
} from "./account-contracts";
import type { AppIconAppearance } from "./app-icons";
import type {
  ArenaLinkQueryInputs,
  ArenaLinkQueryResults,
} from "./arena-link-contracts";
import type { ArrangeTarget } from "./arrange-target";
import type { assistantSend } from "./assistant";
import type { BulkQueryInputs, BulkQueryResults } from "./bulk-contracts";
import type { CanvasQueryInputs, CanvasQueryResults } from "./canvas-contracts";
import type {
  ConversionQueryInputs,
  ConversionQueryResults,
} from "./conversion-contracts";
import type { DownloadActivity } from "./download-activity";
import type {
  DownloaderQueryInputs,
  DownloaderQueryResults,
} from "./downloader-contracts";
import type {
  EmbeddingQueryInputs,
  EmbeddingQueryResults,
} from "./embedding-contracts";
import type {
  ExcerptQueryInputs,
  ExcerptQueryResults,
} from "./excerpt-contracts";
import type { ExploreQueryInputs, ExploreQueryResults } from "./explore-layout";
import type { FeedbackEvent } from "./feedback";
import type { FishQueryInputs, FishQueryResults } from "./fish-contracts";
import type {
  FishMcpQueryInputs,
  FishMcpQueryResults,
} from "./fish-mcp-contracts";
import type { FolderQueryInputs, FolderQueryResults } from "./folder-contracts";
import type { GlobalShortcutStatus } from "./global-shortcuts";
import type {
  InspectQueryInputs,
  InspectQueryResults,
} from "./inspect-contracts";
import type {
  LibraryHealthQueryInputs,
  LibraryHealthQueryResults,
} from "./library-health-contracts";
import type { LibraryMarkSource } from "./library-mark";
import type {
  LibraryRepairQueryInputs,
  LibraryRepairQueryResults,
} from "./library-repair-contracts";
import type {
  LibrarySyncQueryInputs,
  LibrarySyncQueryResults,
} from "./library-sync-contracts";
import type { LogoCrop, LogoSource } from "./logo-crop";
import type { McpHostId, McpInstallHost } from "./mcp-hosts";
import type {
  MediaProcessingQueryInputs,
  MediaProcessingQueryResults,
} from "./media-processing-contracts";
import type {
  MemoryViewQueryInputs,
  MemoryViewQueryResults,
} from "./memory-view";
import type {
  NotificationQueryInputs,
  NotificationQueryResults,
} from "./notification-contracts";
import type {
  PondSyncQueryInputs,
  PondSyncQueryResults,
} from "./pond-sync-contracts";
import type {
  BatchRenameInput,
  CancellableResult,
  EmptyInput,
  OkResult,
  OkSuccess,
  UndoableChange,
} from "./query-contracts-shared";
import type {
  LibraryLocationResult,
  MediaUnderstandInput,
  SystemQueryResults,
} from "./query-contracts-system";
import type { QueueQueryInputs, QueueQueryResults } from "./queue-contracts";
import type { RuleQueryInputs, RuleQueryResults } from "./rule-contracts";
import type {
  SafariExtensionQueryInputs,
  SafariExtensionQueryResults,
} from "./safari-extension-contracts";
import type {
  SavesClipboardQueryInputs,
  SavesClipboardQueryResults,
} from "./saves-clipboard-contracts";
import type { SavesRetrievalInput } from "./saves-contracts-shared";
import type {
  SavesExportQueryInputs,
  SavesExportQueryResults,
} from "./saves-export-contracts";
import type {
  SavesImportQueryInputs,
  SavesImportQueryResults,
} from "./saves-import-contracts";
import type {
  SavesMutationQueryInputs,
  SavesMutationQueryResults,
} from "./saves-mutation-contracts";
import type {
  SavesOpenWithQueryInputs,
  SavesOpenWithQueryResults,
} from "./saves-open-with-contracts";
import type {
  SavesReadQueryInputs,
  SavesReadQueryResults,
} from "./saves-read-contracts";
import type {
  ShareLinkQueryInputs,
  ShareLinkQueryResults,
} from "./share-link-contracts";
import type { StorageOrder } from "./storage-insights";
import type {
  TagGroupQueryInputs,
  TagGroupQueryResults,
} from "./tag-group-contracts";
import type {
  TransferQueryInputs,
  TransferQueryResults,
} from "./transfer-contracts";
import type { WirePrefsPatch } from "./wire";

interface IdInput {
  id: string;
}
interface IdsInput {
  ids: Array<string>;
}
interface NameInput {
  name: string;
}
interface RenameInput {
  from: string;
  to: string;
}
interface FrameInput {
  src: string;
  timeSec: number;
}
interface PathInput {
  path: string;
}
interface ProviderInput {
  provider: string;
}
interface SavedViewInput {
  name: string;
  kind?: SavedView["kind"];
  parentId?: string | null;
  question?: string | null;
  query?: Query | null;
  sortKey?: string;
  sortDir?: string;
  layout?: string | null;
}

export type { OkResult } from "./query-contracts-shared";

export interface QueryInputs
  extends
    AccountQueryInputs,
    LibrarySyncQueryInputs,
    PondSyncQueryInputs,
    SafariExtensionQueryInputs,
    TransferQueryInputs,
    BulkQueryInputs,
    FolderQueryInputs,
    InspectQueryInputs,
    CanvasQueryInputs,
    EmbeddingQueryInputs,
    ExcerptQueryInputs,
    ExploreQueryInputs,
    MemoryViewQueryInputs,
    FishQueryInputs,
    RuleQueryInputs,
    FishMcpQueryInputs,
    ConversionQueryInputs,
    DownloaderQueryInputs,
    SavesReadQueryInputs,
    SavesMutationQueryInputs,
    SavesImportQueryInputs,
    SavesExportQueryInputs,
    SavesClipboardQueryInputs,
    SavesOpenWithQueryInputs,
    QueueQueryInputs,
    ArenaLinkQueryInputs,
    LibraryRepairQueryInputs,
    LibraryHealthQueryInputs,
    NotificationQueryInputs,
    ShareLinkQueryInputs,
    MediaProcessingQueryInputs,
    TagGroupQueryInputs {
  "saves.understandMedia": MediaUnderstandInput;
  "folders.rules.get": { id: string };
  "folders.rules.set": {
    id: string;
    tags: Array<string>;
    applyExisting?: boolean;
  };
  "folders.createBatch": { names: Array<string>; parentId?: string | null };
  "folders.templates.list": EmptyInput;
  "folders.templates.apply": {
    templateId: string;
    parentId?: string | null;
    name?: string;
  };
  "folders.templates.saveFrom": {
    folderId: string;
    includeSubfolders: boolean;
    name: string;
    description?: string;
  };
  "folders.templates.duplicate": { templateId: string };
  "folders.templates.delete": { templateId: string };
  "folders.createWithSaves": {
    name: string;
    parentId?: string | null;
    saveIds: Array<string>;
  };
  "folders.moveBatch": {
    ids: Array<string>;
    parentId: string | null;
    beforeId?: string;
  };
  "folders.arrangeSaves": {
    folderId: string;
    saveIds: Array<string>;
    target: ArrangeTarget;
  };

  "library.restoreBackup": { source?: string; destination?: string };
  "folders.move": { id: string; parentId: string | null; beforeId?: string };
  "folders.assign": {
    saveIds: Array<string>;
    addIds: Array<string>;
    removeIds: Array<string>;
  };
  "savedViews.create": SavedViewInput;
  "savedViews.rename": { id: string; name: string };
  "savedViews.renameBatch": BatchRenameInput;
  "savedViews.update": {
    id: string;
    patch: Partial<Omit<SavedViewInput, "kind">> & { sortOrder?: number };
  };
  "savedViews.setRules": { id: string; query: Query };
  "savedViews.delete": IdInput;
  "savedViews.reorder": IdsInput;
  "folders.create": {
    name: string;
    parentId?: string | null;
    color?: string | null;
  };
  "folders.rename": { id: string; name: string };
  "folders.renameBatch": BatchRenameInput;
  "folders.setColor": { id: string; color: string | null };
  "folders.delete": { id: string; trashContainedSaves?: boolean };
  "folders.setSaveFolders": { saveId: string; folderIds: Array<string> };
  "folders.addSaves": { folderId: string; saveIds: Array<string> };
  "folders.fileFromInbox": { saveIds: Array<string>; folderIds: Array<string> };
  "tags.create": NameInput;
  "tags.rename": RenameInput;
  "tags.merge": { from: string | Array<string>; to: string };
  "tags.update": {
    name: string;
    patch: { starred?: boolean; description?: string | null };
  };
  "tags.delete": { name: string | Array<string> };
  "tags.convertToGroup": NameInput;
  "tags.setForSave": { saveId: string; tags: Array<string> };
  "settings.setVideoDownload": Partial<VideoDownloadSettings> & {
    source?: ExternalSource;
  };
  "settings.setImageDownload": Partial<ImageDownloadSettings> & {
    source?: ExternalSource;
  };
  "settings.setSourceDownloadsCustom": {
    source: ExternalSource;
    custom: boolean;
  };
  "settings.setPrefs": WirePrefsPatch;
  "feedback.emit": { event: FeedbackEvent };
  "notifications.openSettings": EmptyInput;
  "watches.resolve": { source: Source; input: string };
  "watches.add": { source: Source; handle: string; label?: string | null };
  "watches.setLabel": { watchId: string; label: string | null };
  "watches.remove": { watchId: string };
  "video.sampleFrames": {
    src: string;
    maxFrames: number;
    strategy?: "spread" | "embedding";
  };
  "video.preparePreview": { src: string };
  "video.copyFrame": FrameInput;
  "video.saveFrame": FrameInput;
  "video.setThumbnail": FrameInput & { saveId: string };
  "video.copyFilePath": { saveId: string };
  "autoImport.set": {
    id: string;
    enabled?: boolean;
    mode?: "copy" | "move";
    /** The folder's nickname; null or blank clears it. */
    label?: string | null;
  };
  "autoImport.remove": { id: string };
  "autoImport.pickFolder": { id?: string };
  "autoImport.reveal": { id: string };
  /** A link to an iCloud Shared Album or a Google Drive folder. */
  "autoImport.addLink": { link: string };
  "library.createAt": { path: string; name: string };
  "library.identity.update": {
    name?: string;
    icon?: string | null;
    mark?: LibraryMarkSource | null;
    accent?: string | null;
  };
  "library.identity.pickIcon": EmptyInput;
  "library.identity.pondLogo": { tint: string };
  "library.identity.cropIcon": { src: string; crop: LogoCrop };
  "library.rename": {
    name: string;
    icon?: string | null;
    mark?: LibraryMarkSource | null;
    accent?: string | null;
  };
  "library.recent": Record<string, never>;
  "library.status": Record<string, never>;
  "library.recent.pickIcon": PathInput;
  "library.recent.removeIcon": PathInput;
  "library.recent.reveal": PathInput;
  "library.openInNewWindow": PathInput;
  "library.recent.remove": PathInput;
  "library.mergeFrom": { source?: string };
  "library.switchTo": PathInput;
  "library.switchCancel": EmptyInput;
  "library.move": { path?: string };
  "library.backupTo": { path?: string };
  "downloads.history": {
    limit?: number;
    cursor?: { ts: number; id: number } | null;
    q?: string;
    sources?: Array<Source>;
    ops?: Array<Op>;
  };
  "downloads.ingestingOrFailed": EmptyInput;
  "downloads.clearUnfinished": EmptyInput;
  "downloads.activity": EmptyInput;
  "sync.history": { source: Source; accountId?: string; limit?: number };
  "sync.recent": { limit?: number };
  "sync.runs": { days?: number };
  "sync.stats": { days?: number };
  "agent.saveKey": ProviderInput & { key: string };
  "agent.removeKey": ProviderInput;
  "agent.setKeyEnabled": ProviderInput & { enabled: boolean };
  "agent.verifyKey": ProviderInput & { key: string };
  "agent.listModels": ProviderInput;
  "agent.messages": { chatId: string };
  "agent.deleteChat": { chatId: string };
  "agent.renameChat": { chatId: string; title: string };
  "agent.exportChat": { chatId: string };
  "agent.send": z.input<typeof assistantSend>;
  "agent.regenerate": { chatId: string };
  "agent.stop": { chatId: string; requestId: string };
  "agent.searchSaves": SavesRetrievalInput;
  "agent.attachments": IdsInput;
  "agent.pickAttachments": EmptyInput;
  "agent.review": {
    messageId: string;
    changeIds: Array<string>;
    action: "apply" | "undo" | "dismiss";
  };
  "watches.list": EmptyInput;
  "folders.list": EmptyInput;
  "folders.memberships": EmptyInput;
  "settings.get": EmptyInput;
  "settings.ingestToken": EmptyInput;
  "settings.rotateIngestToken": EmptyInput;
  "apiTokens.list": EmptyInput;
  "apiTokens.create": { name: string; scopes: Array<ApiTokenScope> };
  "apiTokens.revoke": { id: string };
  "settings.getOnboarded": EmptyInput;
  "settings.setOnboarded": EmptyInput;
  "settings.getPrefs": EmptyInput;
  "settings.globalShortcutStatus": EmptyInput;
  "settings.appIconAppearance": EmptyInput;
  "agent.keys": EmptyInput;
  "agent.listAvailableModels": EmptyInput;
  "agent.chats": { fishId?: string };
  "agent.newChat": { fishId?: string };
  "agent.startMemorySetup": { fishId?: string };
  "agent.mcpSnippet": { host?: McpHostId };
  "agent.mcpClients": EmptyInput;
  "agent.openMcpInstall": { id: McpInstallHost };
  "library.info": EmptyInput;
  "library.rescan": EmptyInput;
  "library.openInFinder": EmptyInput;
  "library.exportDebugReport": EmptyInput;
  "library.verifyIntegrity": EmptyInput;
  "reset.preferences": EmptyInput;
  "reset.clearVideoCache": EmptyInput;
  "reset.clearThumbnails": EmptyInput;
  "reset.clearWebCache": EmptyInput;
  "reset.factory": EmptyInput;
  "storage.snapshot": EmptyInput;
  "storage.webCache": EmptyInput;
  "storage.largestSaves": {
    limit: number;
    search?: string;
    mediaType?: MediaType;
    source?: string;
    minBytes?: number;
    order?: StorageOrder;
  };
  "storage.largestFiles": {
    limit: number;
    search?: string;
    kind?: string;
    extension?: string;
    order?: StorageOrder;
  };
  "storage.attribution": EmptyInput;
  "storage.duplicates": EmptyInput;
  "storage.applyGuardPrefs": EmptyInput;
  "storage.guardState": EmptyInput;
  "api.restart": EmptyInput;
  "api.status": EmptyInput;
  "updates.applyPrefs": EmptyInput;
  "updates.currentNotice": EmptyInput;
  "updates.lastInstall": EmptyInput;
  "updates.checkNow": EmptyInput;
  "updates.download": EmptyInput;
  "updates.install": EmptyInput;
  "quickCapture.applyPrefs": EmptyInput;
  "window.applyPrefs": EmptyInput;
  "system.applyPrefs": EmptyInput;
  "autoImport.status": EmptyInput;
  "autoImport.signIn": EmptyInput;
  "autoImport.cancelLink": EmptyInput;
  "pipeline.status": EmptyInput;
  "pipeline.inflight": EmptyInput;
  "savedViews.list": EmptyInput;
  "accounts.list": EmptyInput;
  "tagGroups.list": EmptyInput;
  "library.pickFolder": EmptyInput;
  "library.pickExisting": EmptyInput;
  "tags.list": { limit?: number; offset?: number };
}

export interface QueryResults
  extends
    AccountQueryResults,
    LibrarySyncQueryResults,
    PondSyncQueryResults,
    SafariExtensionQueryResults,
    TransferQueryResults,
    BulkQueryResults,
    SystemQueryResults,
    MediaProcessingQueryResults,
    FolderQueryResults,
    InspectQueryResults,
    CanvasQueryResults,
    EmbeddingQueryResults,
    ExcerptQueryResults,
    ExploreQueryResults,
    MemoryViewQueryResults,
    FishQueryResults,
    RuleQueryResults,
    FishMcpQueryResults,
    ConversionQueryResults,
    DownloaderQueryResults,
    SavesReadQueryResults,
    SavesMutationQueryResults,
    SavesImportQueryResults,
    SavesExportQueryResults,
    SavesClipboardQueryResults,
    SavesOpenWithQueryResults,
    QueueQueryResults,
    ArenaLinkQueryResults,
    LibraryRepairQueryResults,
    LibraryHealthQueryResults,
    NotificationQueryResults,
    ShareLinkQueryResults,
    TagGroupQueryResults {
  "folders.rules.get": { tags: Array<string>; inheritedTags: Array<string> };
  "folders.rules.set": OkResult<{ affected: number }>;
  "folders.createBatch": Array<Folder>;
  "folders.templates.list": {
    builtIn: ReadonlyArray<FolderTemplate>;
    custom: Array<FolderTemplate>;
  };
  "folders.templates.apply": { rootId: string; count: number } & UndoableChange;
  "folders.templates.saveFrom": FolderTemplate;
  "folders.templates.duplicate": FolderTemplate;
  "folders.templates.delete": OkSuccess;
  "folders.createWithSaves": Folder & UndoableChange;
  "folders.moveBatch": OkResult<UndoableChange>;
  "folders.arrangeSaves": OkResult;

  "library.recent": Array<{
    path: string;
    name: string;
    available: boolean;
    active: boolean;
    lastOpened: number;
    icon: string | null;
    accent: string | null;
  }>;
  /** One line per Library on this computer: who has it open, whether this computer fetches for it, and what is waiting. */
  "library.status": Array<{
    path: string;
    name: string;
    active: boolean;
    line: string;
  }>;
  "library.identity.update": OkResult<{
    name?: string;
    icon?: string | null;
    mark?: LibraryMarkSource | null;
    accent?: string | null;
  }>;
  "library.identity.pickIcon": LibraryLocationResult<{ image: LogoSource }>;
  "library.identity.cropIcon": LibraryLocationResult<{ icon: string }>;
  "library.identity.pondLogo": LibraryLocationResult<{ icon: string }>;
  "library.rename": OkResult<{ path: string }>;
  "library.recent.pickIcon": LibraryLocationResult<{ icon: string }>;
  "library.recent.removeIcon": OkResult;
  "library.recent.reveal": LibraryLocationResult;
  "library.openInNewWindow": LibraryLocationResult<{ path: string }>;
  "library.recent.remove": OkResult;
  "library.switchCancel": OkResult;
  "library.mergeFrom": CancellableResult<{
    path?: string;
    imported?: number;
    skipped?: number;
  }>;

  "library.restoreBackup": LibraryLocationResult<{
    path: string;
    copied?: number;
  }>;
  "folders.move": OkResult<UndoableChange>;
  "folders.assign": OkResult<UndoableChange>;
  "tags.list": Array<Tag>;
  "tags.rename": OkResult<{ affected: number }>;
  "tags.merge": OkResult<{ affected: number }>;
  "tags.update": OkResult;
  "tags.delete": OkResult<{ affected: number }>;
  "tags.convertToGroup": OkResult;
  "tags.setForSave": OkResult;
  "pipeline.status": { paused: boolean; inflight: number };
  "pipeline.inflight": Array<string>;
  "downloads.ingestingOrFailed": Array<string>;
  "downloads.clearUnfinished": { changed: number; ids: Array<string> };
  "downloads.activity": Array<DownloadActivity>;
  "downloads.history": {
    rows: Array<{
      id: number;
      saveId: string;
      title: string | null;
      url: string;
      source: Source;
      outcome: "complete" | "failed" | "cancelled";
      durationMs: number;
      attempts: number;
      failedOp: Op | null;
      error: { name: string; message: string } | null;
      ts: number;
    }>;
    nextCursor: { ts: number; id: number } | null;
    /** Saves in the whole history. Only the first page counts them. */
    total: number | null;
  };
  "video.sampleFrames": OkResult<{
    duration: number;
    frames: Array<{ bytes: Uint8Array; mimeType: string; timestamp: number }>;
  }>;
  "video.preparePreview": OkResult<{ url: string }>;
  "video.copyFrame": OkResult;
  "video.saveFrame": CancellableResult<{ path: string }>;
  "video.setThumbnail": OkResult;
  "video.copyFilePath": OkResult;

  "savedViews.list": Array<SavedView>;
  "savedViews.create": OkResult<{ id: string }>;
  "savedViews.rename": OkResult;
  "savedViews.renameBatch": OkResult<{ renamed: number }>;
  "savedViews.update": OkResult;
  "savedViews.setRules": OkResult;
  "savedViews.delete": OkResult;
  "savedViews.reorder": OkResult;
  "folders.list": Array<Folder>;
  "folders.create": Folder;
  "folders.rename": OkResult;
  "folders.renameBatch": OkResult<{ renamed: number }>;
  "folders.setColor": OkResult;
  "folders.delete": OkResult;
  "folders.memberships": Array<{ saveId: string; folderId: string }>;
  "folders.setSaveFolders": OkResult<UndoableChange>;
  "folders.addSaves": OkResult<UndoableChange>;
  "folders.fileFromInbox": OkResult<UndoableChange>;
  "tags.create": OkResult;
  "agent.saveKey": OkResult;
  "settings.getPrefs": Prefs;
  "settings.globalShortcutStatus": GlobalShortcutStatus;
  "settings.appIconAppearance": AppIconAppearance;
  "settings.setPrefs": OkSuccess<{ prefs: Prefs }>;
  "feedback.emit": OkResult;
  "notifications.openSettings": OkResult;
}

export type QueryName = keyof QueryInputs;
export type QueryInput<Name extends QueryName> = QueryInputs[Name];
export type QueryResult<Name extends QueryName> = QueryResults[Name];
export type QueryArguments<Name extends QueryName> =
  EmptyInput extends QueryInput<Name>
    ? [params?: QueryInput<Name>]
    : [params: QueryInput<Name>];
export type QueryClient = <Name extends QueryName>(
  name: Name,
  ...args: QueryArguments<Name>
) => Promise<QueryResult<Name>>;
