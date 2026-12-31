import log from "electron-log/main.js";
import type { NoteLockStatus } from "../../../shared/locked-note";
import { MIN_LOCK_PASSWORD_LENGTH } from "../../../shared/locked-note";
import { libraryScope } from "../../database/guest";
import type { LibraryScope } from "../../database/guest";
import { besideLibrary } from "../../db";
import { libraryRoot, resolvePaths } from "../../paths";
import { libraryStillOpen } from "../open-library";
import { NoteLockedError, refuseAgentCall } from "./agent-scope";
import {
  createLibraryLock,
  LockFileError,
  readLockFile,
  unlockLibrary,
} from "./library-key";
import type { LibraryKey } from "./library-key";

/**
 * An open unlock session: the Library Lock Key in memory, for the Library it
 * belongs to. Only the main process holds it. The renderer only learns whether
 * locked Notes are open.
 */
interface Session {
  libraryId: string;
  key: LibraryKey;
  /** The Library the session opened in, so its windows hear when it ends from a timer. */
  scope: LibraryScope;
}

/**
 * One session for each Library with locked Notes open, by the Library's folder. Two
 * windows show two Libraries, and a lock check in one must leave the other's Notes open.
 */
const sessions = new Map<string, Session>();
const listeners = new Set<(status: NoteLockStatus) => void>();

/** Tells the listeners the status of the Library the running code is in. */
function emit(): void {
  if (listeners.size === 0) return;
  void noteLockStatus().then(
    (status) => {
      for (const listener of listeners) listener(status);
    },
    (cause: unknown) => {
      log.warn("[pond note-lock] couldn't read the lock status", cause);
    },
  );
}

/**
 * Calls `listener` whenever locked Notes open or close. It runs in the Library whose
 * Notes changed, so what it sends reaches that Library's windows.
 */
export function onNoteLockChange(
  listener: (status: NoteLockStatus) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function end(root: string): Session | null {
  const session = sessions.get(root);
  if (!session) return null;
  session.key.close();
  sessions.delete(root);
  return session;
}

/** This Library's open Lock Key, or null. Another Library's key is never used, and stays open. */
export function currentLibraryKey(): LibraryKey | null {
  const root = libraryRoot();
  const session = sessions.get(root);
  if (!session) return null;
  /** A caller whose own Library has closed gets no key, and leaves the open Libraries' keys alone. */
  if (!libraryStillOpen()) return null;
  if (session.key.closed) {
    end(root);
    emit();
    return null;
  }
  return session.key;
}

/** Whether any Library has locked Notes open. */
export function anyNotesUnlocked(): boolean {
  return sessions.size > 0;
}

export function requireLibraryKey(): LibraryKey {
  refuseAgentCall();
  const key = currentLibraryKey();
  if (!key) throw new NoteLockedError();
  return key;
}

export async function noteLockStatus(): Promise<NoteLockStatus> {
  const unlocked = currentLibraryKey() !== null;
  if (unlocked) return { hasPassword: true, unlocked };
  const lock = await readLockFile(libraryRoot()).catch(() => null);
  return { hasPassword: lock !== null, unlocked: false };
}

/**
 * Opens locked Notes with a Library Lock Key that some unlock method already
 * released. The password below is one method. Touch ID (#1242) is meant to be
 * another: it releases the same key from the Keychain and hands it here. The
 * session takes ownership of `key` and closes it when it ends.
 */
export async function adoptLibraryKey(key: LibraryKey): Promise<void> {
  const root = libraryRoot();
  const lock = await readLockFile(root);
  if (!lock || lock.keyId !== key.id) {
    key.close();
    throw new LockFileError("That key doesn't belong to this Library.");
  }
  end(root);
  sessions.set(root, {
    libraryId: resolvePaths().libraryId,
    key,
    scope: libraryScope(),
  });
  emit();
}

/** One scrypt derivation at a time: each takes 128 MiB, so repeated clicks must not stack them. */
let attempts: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const next = attempts.then(run, run);
  attempts = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/** Opens this Library's locked Notes with its Lock Password. */
export function unlockWithPassword(password: string): Promise<void> {
  return oneAtATime(async () => {
    const key = await unlockLibrary(libraryRoot(), password);
    await adoptLibraryKey(key);
  });
}

/** Sets this Library's Lock Password, the first time a Note is locked, and opens the session with it. */
export function createLockPassword(password: string): Promise<void> {
  if (password.length < MIN_LOCK_PASSWORD_LENGTH) {
    return Promise.reject(
      new RangeError(
        `A Lock Password needs at least ${MIN_LOCK_PASSWORD_LENGTH} characters.`,
      ),
    );
  }
  return oneAtATime(async () => {
    const key = await createLibraryLock(libraryRoot(), password);
    await adoptLibraryKey(key);
  });
}

/** Closes this Library's locked Notes and wipes its key from memory. */
export function lockNotesNow(): void {
  if (end(libraryRoot())) emit();
}

function lockWhere(closes: (session: Session) => boolean): void {
  for (const [root, session] of sessions) {
    if (!closes(session)) continue;
    end(root);
    session.scope(emit);
  }
}

/** Closes every Library's locked Notes: the computer slept, locked its screen or sat idle. */
export function lockAllNotes(): void {
  lockWhere(() => true);
}

/**
 * Closes the locked Notes of the Library the first window shows, and of any that has
 * closed. A Library a second window shows keeps its own.
 */
export function lockFirstWindowNotes(): void {
  lockWhere((session) => besideLibrary(session.libraryId) === null);
}
