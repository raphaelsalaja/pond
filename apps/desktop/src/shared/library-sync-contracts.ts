import type {
  EmptyInput,
  OkResult,
  ReasonResult,
} from "./query-contracts-shared";

/** An S3-compatible bucket: Amazon S3, Cloudflare R2, Backblaze B2 or MinIO. */
export interface LibrarySyncBucket {
  kind?: "bucket";
  /** Empty for Amazon S3. */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** A Library in the Pond Sync account this computer is signed in to, by the Library's id. */
export interface LibrarySyncPondLibrary {
  kind: "pond";
  library: string;
}

/** Where a Library syncs: a bucket the user owns, or Pond Sync. */
export type LibrarySyncTarget = LibrarySyncBucket | LibrarySyncPondLibrary;

export type LibrarySyncSecretKind = "password" | "recovery";

/** Why the bucket couldn't be used. */
export type LibrarySyncBucketFailure =
  | "keys_rejected"
  | "no_bucket"
  | "unreachable"
  | "bucket_error"
  | "newer_format"
  | "signed_out"
  | "plan_required"
  | "quota_exceeded";

/** What the bucket holds: nothing yet, this Library, or another Library. */
export type LibrarySyncBucketContents =
  | "empty"
  | "this_library"
  | "other_library";

export interface LibrarySyncProgress {
  phase: "sending" | "receiving";
  done: number;
  total: number;
}

export type LibrarySyncState =
  | "off"
  | "syncing"
  | "idle"
  | "paused"
  | "offline"
  | "error"
  | "blocked";

export interface LibrarySyncJoin {
  path: string;
  state: "downloading" | "ready" | "failed";
  progress: LibrarySyncProgress | null;
  error: string | null;
}

export interface LibrarySyncStatus {
  state: LibrarySyncState;
  /** What the Library syncs through, or null when sync is off. */
  service: "bucket" | "pond" | null;
  bucket: string | null;
  endpoint: string | null;
  lastSyncedAt: number | null;
  progress: LibrarySyncProgress | null;
  error: string | null;
  /** Set when `state` is `blocked`: the cloud drive the Library is in, or `copy` for a copy of a synced Library. */
  blockedBy: string | null;
  /** A synced Library being downloaded into a new folder, before it opens. */
  join: LibrarySyncJoin | null;
}

export interface LibrarySyncQueryInputs {
  "librarySync.status": EmptyInput;
  "librarySync.checkBucket": LibrarySyncTarget;
  "librarySync.create": { bucket: LibrarySyncTarget; password: string };
  "librarySync.connect": {
    bucket: LibrarySyncTarget;
    secret: string;
    kind: LibrarySyncSecretKind;
  };
  "librarySync.join": {
    bucket: LibrarySyncTarget;
    secret: string;
    kind: LibrarySyncSecretKind;
  };
  "librarySync.dismissJoin": EmptyInput;
  "librarySync.syncNow": EmptyInput;
  "librarySync.pause": EmptyInput;
  "librarySync.resume": EmptyInput;
  "librarySync.disconnect": EmptyInput;
  "librarySync.pairing": EmptyInput;
  "librarySync.iCloud": EmptyInput;
}

/** Where the open Library stands with iCloud Drive, which an iPhone can open it from without a bucket. */
export interface LibrarySyncICloud {
  /** The Library folder's name, such as `Archive.pond`. */
  name: string;
  inICloud: boolean;
  /** Where Move to iCloud Drive puts it, or null when that isn't offered here. */
  movePath: string | null;
}

export interface LibrarySyncQueryResults {
  "librarySync.status": LibrarySyncStatus & {
    /** Whether Settings shows how to open the Library on iPhone. */
    offersIPhone: boolean;
  };
  "librarySync.checkBucket": ReasonResult<
    LibrarySyncBucketFailure,
    { contents: LibrarySyncBucketContents }
  >;
  "librarySync.create": ReasonResult<
    LibrarySyncBucketFailure | "not_empty" | "no_library" | "in_cloud_drive",
    { recoveryCode: string }
  >;
  "librarySync.connect": ReasonResult<
    | LibrarySyncBucketFailure
    | "wrong_secret"
    | "empty"
    | "other_library"
    | "no_library"
    | "in_cloud_drive"
  >;
  "librarySync.join": ReasonResult<
    | LibrarySyncBucketFailure
    | "wrong_secret"
    | "empty"
    | "this_library"
    | "cancelled"
    | "not_empty_folder",
    { path: string }
  >;
  "librarySync.dismissJoin": OkResult;
  "librarySync.syncNow": OkResult;
  "librarySync.pause": OkResult;
  "librarySync.resume": OkResult;
  "librarySync.disconnect": OkResult;
  /** A `pond://pair` link for a phone to scan. It holds the bucket's keys and the Library key. */
  "librarySync.pairing": ReasonResult<"off", { link: string }>;
  "librarySync.iCloud": LibrarySyncICloud;
}
