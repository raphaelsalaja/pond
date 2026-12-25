import type {
  Op,
  Prefs,
  Save,
  Source,
  SyncAction,
  TaskDeferredReason,
  TaskStatus,
} from "@pond/schema/db";

export type WireJson =
  | string
  | number
  | boolean
  | null
  | Date
  | ReadonlyArray<WireJson>
  | { readonly [key: string]: WireJson | undefined };

export interface WireRow {
  readonly [key: string]: WireJson | undefined;
}

/** `interface` types get no implicit index signature, so `WireRow` cannot describe these. */

/** Folder and Saved View settings are merged field by field, so a patch names only what changed. */
type PrefsEntriesKey = "folderViews" | "savedViewViews";

export type PrefsSectionPatch<K extends keyof Prefs> =
  | Partial<Prefs[K]>
  | (K extends PrefsEntriesKey
      ? Record<string, Partial<Prefs[K][string]>>
      : never);

export type WirePrefsPatch = { [K in keyof Prefs]?: PrefsSectionPatch<K> };

export interface WireTask {
  op: Op;
  status: TaskStatus;
  attempts: number;
  maxAttempts: number;
  generationId?: string | null;
  deferredReason?: TaskDeferredReason | null;
  lastError: string | null;
  nextRunAt: number;
  leaseExpiresAt?: number | null;
  failedAt?: number | null;
  completedAt?: number | null;
  updatedAt: number;
  interactive?: boolean;
}

export type WireSaveRow = Omit<
  Save,
  "embedding" | "clipEmbedding" | "transcript" | "rawSlim"
>;

export type WireSave = Omit<
  WireSaveRow,
  | "savedAt"
  | "createdAt"
  | "deletedAt"
  | "editedAt"
  | "publishedAt"
  | "takenAt"
  | "ingestStartedAt"
  | "ingestCompletedAt"
> & {
  savedAt: number;
  createdAt: number;
  deletedAt: number | null;
  editedAt: number | null;
  publishedAt: number | null;
  takenAt: number | null;
  ingestStartedAt: number | null;
  ingestCompletedAt: number | null;
  tasks?: Array<WireTask>;
};

export type WireSyncPayload = WireRow | ReadonlyArray<WireRow> | null;

/** Windows never read the old row, so it stays in the main process. */
export type WireSyncAction = Omit<
  SyncAction,
  "createdAt" | "data" | "prevData"
> & {
  createdAt: number;
  data: WireSyncPayload;
};

export type WireSyncState =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "auth_required"
  | "paused";

export interface WireSessionImported {
  source: Source;
  accountId: string;
}

export type SessionImportFailureReason =
  | "no_cookie_domain"
  | "no_cookies_for_source_domain"
  | "no_auth_cookies_in_payload"
  | "session_not_authenticated";

export interface WireSessionImportFailed {
  source: Source;
  reason: SessionImportFailureReason;
}

export interface WireSyncStatusUpdate {
  accountId: string;
  source: Source;
  state: WireSyncState;
  message?: string;
  progress?: { current: number; total: number };
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

export interface UndoLatestResult {
  ok: boolean;
  /** The reversed step, or null when the history had nothing to reverse. */
  step: string | null;
}

export interface WireUndoState extends UndoLatestResult {
  canUndo: boolean;
  canRedo: boolean;
}

/** `stale` means newer changes sit above the step, so reversing it would skip them. */
export type UndoStepOutcome = "done" | "stale" | "failed";

export interface WireUndoStepState {
  outcome: UndoStepOutcome;
  canUndo: boolean;
  canRedo: boolean;
}
