import { AsyncLocalStorage } from "node:async_hooks";
import log from "electron-log/main.js";
import type { NoteLockStatus } from "../../../shared/locked-note";
import { MIN_LOCK_PASSWORD_LENGTH } from "../../../shared/locked-note";
import { libraryRoot } from "../../paths";
import {
  createLibraryLock,
  LockFileError,
  readLockFile,
  unlockLibrary,
} from "./library-key";
import type { LibraryKey } from "./library-key";

/**
 * The open unlock session: the Library Lock Key in memory, for the Library it
 * belongs to. Only the main process holds it. The renderer only learns whether
 * locked Notes are open.
 */
interface Session {
  root: string;
  key: LibraryKey;
}

let session: Session | null = null;
const listeners = new Set<(status: NoteLockStatus) => void>();

/** A locked Note was asked for while its Library's locked Notes are closed. */
export class NoteLockedError extends Error {
  constructor(
    message = "This Note is locked. Unlock it with the Lock Password first.",
  ) {
    super(message);
    this.name = "NoteLockedError";
  }
}

export const AGENT_LOCKED_NOTE =
  "This Note is locked. Agents can't read or change locked Notes.";

const agentCalls = new AsyncLocalStorage<true>();

/**
 * Runs an agent's operation. Inside it no locked Note opens, even while the
 * Library is unlocked, and the check runs where the Note is read: after any
 * lock already waiting in that Note's queue.
 */
export function runAsAgent<T>(run: () => Promise<T>): Promise<T> {
  return agentCalls.run(true, run);
}

/** Whether the current call came from an agent, through `runAsAgent`. */
export function isAgentCall(): boolean {
  return agentCalls.getStore() === true;
}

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

/** Calls `listener` whenever locked Notes open or close. */
export function onNoteLockChange(
  listener: (status: NoteLockStatus) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function end(): boolean {
  if (!session) return false;
  session.key.close();
  session = null;
  return true;
}

/** The open Library Lock Key, or null. A key opened for another Library is closed, never used. */
export function currentLibraryKey(): LibraryKey | null {
  if (!session) return null;
  if (session.root !== libraryRoot() || session.key.closed) {
    end();
    emit();
    return null;
  }
  return session.key;
}

export function requireLibraryKey(): LibraryKey {
  if (agentCalls.getStore()) throw new NoteLockedError(AGENT_LOCKED_NOTE);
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
  end();
  session = { root, key };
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

/** Closes locked Notes and wipes the key from memory. */
export function lockNotesNow(): void {
  if (end()) emit();
}
