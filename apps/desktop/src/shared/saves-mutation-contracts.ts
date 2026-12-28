import type { ExternalSource } from "@pond/schema/sources";
import type { DerivedStamps } from "./derived-text";
import type {
  DuplicateDismissal,
  DuplicateIndexStatus,
  DuplicateScan,
} from "./duplicate-contracts";
import type {
  NoteLockStatus,
  NoteLockTouchId,
  TouchIdResult,
} from "./locked-note";
import type {
  BatchRenameInput,
  CancellableResult,
  EmptyInput,
  OkResult,
  OkSuccess,
  UndoableChange,
} from "./query-contracts-shared";
import type { SavesDerivedPatch, SavesIdInput } from "./saves-contracts-shared";

export interface SplitAllProgress {
  running: boolean;
  total: number;
  processed: number;
  split: number;
  created: number;
  failed: number;
}

/** A Note's Markdown as the editor shows it, with the file's frontmatter held apart. */
export interface NoteContent {
  markdown: string;
  frontmatter: string;
  path: string | null;
  /** The file's hash as it was read, or nothing when the Note has no readable file yet. */
  revision: string | null;
}

/** The file revision an edit was made from, so a changed file can merge instead of losing words. */
export interface NoteBase {
  /** sha256 of note.md the text was read from or written as; null when the Note has no file yet. */
  revision: string | null;
  markdown: string;
}

/** The editor's body, or the whole file when it is edited as source. */
export type NoteWriteInput =
  | { markdown: string; base?: NoteBase }
  | { source: string };

/** A file now stored in a Note's folder, linked from the Note by its relative path. */
export interface NoteFileLink {
  path: string;
  name: string;
  image: boolean;
}

/** Files on disk, the image on the clipboard, or a screenshot the user takes now. */
export type NoteFilesInput =
  | { paths: Array<string> }
  | { clipboard: true }
  | { screenshot: true };

/**
 * A note-relative file the extracted Markdown links to. `token` stands in for
 * the link in `markdown` until the file has its path in the new Note's folder.
 */
export interface NoteExtractAsset {
  token: string;
  href: string;
  path: string;
}

/** Blocks moved out of a Note into a new one, as Markdown and the files it links to. */
export interface NoteExtractInput {
  sourceId: string;
  markdown: string;
  assets: Array<NoteExtractAsset>;
}

/** Blocks added to an existing Note, as Markdown and the files it links to. */
export type NoteAppendInput = NoteExtractInput & { targetId: string };

export interface SavesMutationQueryInputs {
  "saves.emptyTrash": EmptyInput;
  "saves.restoreAll": EmptyInput;
  "saves.retryFailed": { ids?: Array<string> };
  "saves.skipIngest": { ids: Array<string> };
  "saves.resumeIngest": { ids: Array<string> };
  "saves.setPhash": { id: string; phash: string | null };
  "saves.setEmbedding": {
    id: string;
    embedding: Array<number> | null;
    embeddingModel: string | null;
    embeddingInput: string | null;
    /** The fingerprint `saves.embeddingInput` gave with the text, so the Library can keep the vector. */
    content?: string | null;
  };
  "saves.rebuildTextEmbeddings": { ids?: Array<string> };
  "saves.patchDerived": {
    id: string;
    patch: SavesDerivedPatch;
    replaces?: DerivedStamps;
  };
  "saves.ensureTextCover": { id: string; force?: boolean };
  "saves.mergeDuplicates": { keepId: string; ids: Array<string> };
  "saves.split": { ids: Array<string> };
  "saves.group": { ids: Array<string> };
  "saves.splittableCount": EmptyInput;
  "saves.splitAll": EmptyInput;
  "saves.splitAllStatus": EmptyInput;
  "saves.batchRename": BatchRenameInput;
  "saves.batchEditExtension": { ids: Array<string>; extension: string };
  "saves.activateFont": SavesIdInput;
  "saves.deactivateFont": SavesIdInput;
  "saves.setAudioAnalysis": { id: string; bpm: number };
  "saves.setCustomThumbnail": SavesIdInput;
  "saves.setThumbnailFromClipboard": SavesIdInput;
  "saves.setGifThumbnail": {
    id: string;
    src: string;
    frameIndex: number;
  };
  "saves.setImageThumbnail": {
    id: string;
    src: string;
  };
  "saves.loadSubtitles": SavesIdInput;
  "saves.replaceFile": SavesIdInput;
  "saves.removeCustomThumbnail": SavesIdInput;
  "saves.backfillColors": EmptyInput;
  "saves.backfillMetadata": EmptyInput;
  "saves.reanalyzeColors": SavesIdInput;
  "saves.setPrimaryColor": { id: string; color: string | null };
  "saves.convertTextEncoding": SavesIdInput & { fileIndex: number };
  "saves.exportDotLottie": SavesIdInput & { fileIndex: number };
  "saves.readNote": SavesIdInput;
  "saves.writeNote": SavesIdInput & NoteWriteInput;
  "saves.retitleNote": SavesIdInput & { previous: string | null };
  "saves.addNoteFiles": SavesIdInput & NoteFilesInput;
  "saves.extractNote": NoteExtractInput;
  "saves.appendNote": NoteAppendInput;
  "saves.listNoteVersions": SavesIdInput;
  "saves.readNoteVersion": SavesIdInput & { name: string };
  "saves.restoreNoteVersion": SavesIdInput & { name: string };
  "saves.noteLockStatus": EmptyInput;
  "saves.createLockPassword": { password: string };
  "saves.unlockNotes": { password: string };
  "saves.noteLockTouchId": EmptyInput;
  "saves.unlockNotesWithTouchId": EmptyInput;
  "saves.setNoteLockTouchId": { enabled: boolean };
  "saves.lockNotesNow": EmptyInput;
  "saves.lockNote": SavesIdInput;
  "saves.removeNoteLock": SavesIdInput;
  "saves.regeneratePoster": SavesIdInput;
  "saves.downloadVideo": { ids: Array<string> };
  "saves.removeVideo": { ids: Array<string> };
  "saves.missingVideoCount": { source?: ExternalSource };
  "saves.downloadMissingVideos": { source?: ExternalSource };
  "saves.findDuplicates": { ids?: Array<string> };
  "saves.duplicateIndexStatus": EmptyInput;
  "saves.rebuildDuplicateIndex": EmptyInput;
  "saves.dismissDuplicates": { pairs: Array<DuplicateDismissal> };
}

export interface SavesMutationQueryResults {
  "saves.emptyTrash": OkResult<{ count: number }>;
  "saves.restoreAll": OkResult<{ count: number }>;
  "saves.retryFailed": OkResult<{ requeued: number }>;
  "saves.skipIngest": OkResult<{ skipped: number }>;
  "saves.resumeIngest": OkResult<{ resumed: number }>;
  "saves.setPhash": OkResult;
  "saves.setEmbedding": OkResult<{ embeddingInput: string | null }>;
  "saves.rebuildTextEmbeddings": OkResult<{ cleared: number }>;
  "saves.patchDerived": OkResult;
  "saves.ensureTextCover": OkResult<{ captured: number }>;
  "saves.mergeDuplicates": OkResult<{ trashed: number }>;
  "saves.split": OkResult<{ split: number; created: number }>;
  "saves.group": OkResult<{ id: string; grouped: number } & UndoableChange>;
  "saves.splittableCount": { count: number };
  "saves.splitAll": SplitAllProgress;
  "saves.splitAllStatus": SplitAllProgress;
  "saves.batchRename": OkResult<{ renamed: number }>;
  "saves.batchEditExtension": OkSuccess<{
    changed: number;
    changedFiles: number;
    skipped: number;
  }>;
  "saves.activateFont": OkResult<{ path: string; requiresSignIn?: boolean }>;
  "saves.deactivateFont": OkResult;
  "saves.setAudioAnalysis": OkResult;
  "saves.setCustomThumbnail": CancellableResult;
  "saves.setThumbnailFromClipboard": OkResult;
  "saves.setGifThumbnail": OkResult;
  "saves.setImageThumbnail": OkResult;
  "saves.loadSubtitles": CancellableResult;
  "saves.replaceFile": CancellableResult;
  "saves.removeCustomThumbnail": OkResult;
  "saves.backfillColors": OkResult<{ updated: number }>;
  "saves.backfillMetadata": OkResult<{ updated: number }>;
  "saves.reanalyzeColors": OkResult<{ updated: boolean }>;
  "saves.setPrimaryColor": OkResult;
  "saves.convertTextEncoding": OkResult<{ updated: boolean }>;
  "saves.exportDotLottie": CancellableResult;
  "saves.readNote": OkResult<NoteContent>;
  "saves.writeNote": OkResult<{ revision: string | null; merged?: string }>;
  "saves.retitleNote": OkResult;
  "saves.addNoteFiles": OkResult<{ files: Array<NoteFileLink> }>;
  "saves.extractNote": OkResult<{ id: string }>;
  "saves.appendNote": OkResult<{ revision: string | null }>;
  "saves.listNoteVersions": OkResult<{
    versions: Array<{ name: string; createdAt: number; sizeBytes: number }>;
  }>;
  "saves.readNoteVersion": OkResult<{ source: string }>;
  "saves.restoreNoteVersion": OkResult;
  "saves.noteLockStatus": NoteLockStatus;
  "saves.createLockPassword": OkResult;
  "saves.unlockNotes": OkResult;
  "saves.noteLockTouchId": NoteLockTouchId;
  "saves.unlockNotesWithTouchId": TouchIdResult;
  "saves.setNoteLockTouchId": TouchIdResult;
  "saves.lockNotesNow": OkResult;
  "saves.lockNote": OkResult;
  "saves.removeNoteLock": OkResult;
  "saves.regeneratePoster": OkResult;
  "saves.downloadVideo": OkResult<{ queued: number }>;
  "saves.removeVideo": OkResult<{ removed: number }>;
  "saves.missingVideoCount": { count: number };
  "saves.downloadMissingVideos": OkResult<{ queued: number }>;
  "saves.findDuplicates": DuplicateScan;
  "saves.duplicateIndexStatus": DuplicateIndexStatus;
  "saves.rebuildDuplicateIndex": OkResult<{ assets: number }>;
  "saves.dismissDuplicates": OkResult<{ dismissed: number }>;
}
