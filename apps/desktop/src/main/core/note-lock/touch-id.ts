/**
 * Touch ID for locked Notes, on macOS only. It is a second way to release the
 * same Library Lock Key the password opens, never a replacement for it.
 *
 * The `pond-note-lock` helper (apps/desktop/note-lock/main.swift) wraps the
 * key to a Secure Enclave key that can only be used on this Mac, after a
 * Touch ID match with the fingerprints enrolled when Touch ID was turned on.
 * Pond keeps that wrapped record in its own secret store, under the key's id.
 * The store lives in Pond's app data on this Mac, never in the Library, so a
 * copied or synced Library still needs the Lock Password.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import type {
  NoteLockTouchId,
  TouchIdResult,
} from "../../../shared/locked-note";
import { deleteSecret, getSecret, setSecret } from "../../keychain";
import { libraryRoot } from "../../paths";
import { LibraryKey, readLockFile } from "./library-key";
import { adoptLibraryKey, currentLibraryKey } from "./session";

const HELPER = "pond-note-lock";
const ACCOUNT_PREFIX = "note-lock-touch-id:";
/** The Touch ID sheet waits for a finger; past this the helper is stopped and the password is the way in. */
const HELPER_TIMEOUT_MS = 120_000;

/** The helper's exit codes; keep in step with note-lock/main.swift. */
export const HelperExit = {
  ok: 0,
  failed: 1,
  cancelled: 2,
  invalidated: 3,
  unavailable: 4,
} as const;

export interface HelperRun {
  code: number;
  stdout: string;
}

/** The two things Touch ID touches outside Pond: the helper, and Pond's secret store. */
export interface TouchIdPort {
  platform: NodeJS.Platform;
  helperAvailable: () => boolean;
  runHelper: (args: Array<string>, input: string) => Promise<HelperRun>;
  getSecret: (account: string) => Promise<string | null>;
  setSecret: (account: string, value: string) => Promise<void>;
  deleteSecret: (account: string) => Promise<void>;
}

const StoredRecordSchema = z.object({
  /** Which password slots the record was made under; a new password drops it. */
  slots: z.string(),
  /** The helper's record, opaque to Pond. */
  record: z.string(),
});

type StoredRecord = z.infer<typeof StoredRecordSchema>;

type LockFile = NonNullable<Awaited<ReturnType<typeof readLockFile>>>;

const UNLOCK_REASON = "unlock locked Notes";
const TURN_ON_REASON = "use Touch ID for locked Notes";

const COPY = {
  notSetUp:
    "Touch ID isn't turned on for this Library. Enter the Lock Password.",
  passwordChanged:
    "The Lock Password changed. Enter it, then turn on Touch ID again.",
  fingerprintsChanged:
    "Touch ID changed on this Mac. Enter the Lock Password, then turn on Touch ID again.",
  unavailable: "Touch ID isn't available right now. Enter the Lock Password.",
  failed: "Couldn't unlock with Touch ID. Enter the Lock Password.",
  noLock: "This Library has no Lock Password yet.",
  closed: "Unlock locked Notes with the Lock Password first.",
  turnOnFailed: "Couldn't turn on Touch ID. Try again.",
} as const;

function accountFor(keyId: string): string {
  return `${ACCOUNT_PREFIX}${keyId}`;
}

/** A fingerprint of the password slots. Changing the password on any Mac changes it. */
export function passwordSlotsDigest(lock: LockFile): string {
  const slots = lock.slots.filter((slot) => slot.kind === "password");
  return createHash("sha256").update(JSON.stringify(slots)).digest("base64");
}

function parseStored(value: string | null): StoredRecord | null {
  if (!value) return null;
  try {
    const parsed = StoredRecordSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    /** A damaged entry reads as not set up, and the password still opens the Library. */
    return null;
  }
}

export function createTouchId(port: TouchIdPort) {
  const supported = (): boolean =>
    port.platform === "darwin" && port.helperAvailable();

  async function available(): Promise<boolean> {
    if (!supported()) return false;
    try {
      const run = await port.runHelper(["available"], "");
      return run.code === HelperExit.ok;
    } catch (error) {
      log.warn("[pond note-lock] couldn't ask about Touch ID", error);
      return false;
    }
  }

  async function stored(lock: LockFile): Promise<StoredRecord | null> {
    return parseStored(await port.getSecret(accountFor(lock.keyId)));
  }

  /** Off on other platforms and Macs without Touch ID, so they show no Touch ID controls. */
  async function status(): Promise<NoteLockTouchId> {
    if (!(await available())) return "unavailable";
    const lock = await readLockFile(libraryRoot()).catch(() => null);
    if (!lock) return "off";
    const record = await stored(lock);
    return record?.slots === passwordSlotsDigest(lock) ? "on" : "off";
  }

  /** Wraps the open key for Touch ID on this Mac. Asks for a finger once, so a broken sensor shows now. */
  async function turnOn(): Promise<TouchIdResult> {
    if (!supported()) return { ok: false, error: COPY.unavailable };
    const key = currentLibraryKey();
    if (!key) return { ok: false, error: COPY.closed };
    const lock = await readLockFile(libraryRoot());
    if (!lock || lock.keyId !== key.id)
      return { ok: false, error: COPY.closed };
    const run = await port.runHelper(
      ["seal", key.id, TURN_ON_REASON],
      key.material().toString("base64"),
    );
    if (run.code === HelperExit.cancelled) {
      return { ok: false, error: "", cancelled: true };
    }
    if (run.code === HelperExit.unavailable) {
      return { ok: false, error: COPY.unavailable };
    }
    if (run.code !== HelperExit.ok || !run.stdout) {
      return { ok: false, error: COPY.turnOnFailed };
    }
    const entry: StoredRecord = {
      slots: passwordSlotsDigest(lock),
      record: run.stdout,
    };
    await port.setSecret(accountFor(lock.keyId), JSON.stringify(entry));
    return { ok: true };
  }

  /** Forgets this Library's Touch ID record on this Mac. The password still works. */
  async function turnOff(): Promise<TouchIdResult> {
    const lock = await readLockFile(libraryRoot()).catch(() => null);
    if (lock) await port.deleteSecret(accountFor(lock.keyId));
    return { ok: true };
  }

  async function forget(lock: LockFile): Promise<void> {
    await port.deleteSecret(accountFor(lock.keyId)).catch((cause: unknown) => {
      log.warn("[pond note-lock] couldn't forget a Touch ID record", cause);
    });
  }

  async function unlockOnce(): Promise<TouchIdResult> {
    if (!supported()) return { ok: false, error: COPY.unavailable };
    const lock = await readLockFile(libraryRoot());
    if (!lock) return { ok: false, error: COPY.noLock };
    const record = await stored(lock);
    if (!record) return { ok: false, error: COPY.notSetUp };
    if (record.slots !== passwordSlotsDigest(lock)) {
      await forget(lock);
      return { ok: false, error: COPY.passwordChanged };
    }
    const run = await port.runHelper(
      ["open", lock.keyId, UNLOCK_REASON],
      record.record,
    );
    switch (run.code) {
      case HelperExit.ok:
        break;
      case HelperExit.cancelled:
        return { ok: false, error: "", cancelled: true };
      case HelperExit.invalidated:
        await forget(lock);
        return { ok: false, error: COPY.fingerprintsChanged };
      case HelperExit.unavailable:
        return { ok: false, error: COPY.unavailable };
      default:
        return { ok: false, error: COPY.failed };
    }
    const bytes = Buffer.from(run.stdout.trim(), "base64");
    try {
      await adoptLibraryKey(new LibraryKey(lock.keyId, bytes));
    } catch (error) {
      log.warn(
        "[pond note-lock] Touch ID released a key that didn't fit",
        error,
      );
      await forget(lock);
      return { ok: false, error: COPY.failed };
    } finally {
      bytes.fill(0);
    }
    return { ok: true };
  }

  /** One Touch ID sheet at a time: a second click waits for the first answer. */
  let unlocking: Promise<TouchIdResult> | null = null;
  function unlock(): Promise<TouchIdResult> {
    unlocking ??= unlockOnce().finally(() => {
      unlocking = null;
    });
    return unlocking;
  }

  return { status, turnOn, turnOff, unlock };
}

function helperPath(): string | null {
  if (process.platform !== "darwin") return null;
  /** Unpackaged runs start from apps/desktop or from a script inside it. */
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, "bin", HELPER)]
    : [
        join(app.getAppPath(), "resources", "bin", HELPER),
        join(process.cwd(), "resources", "bin", HELPER),
      ];
  return candidates.find((path) => existsSync(path)) ?? null;
}

function runHelper(args: Array<string>, input: string): Promise<HelperRun> {
  const path = helperPath();
  if (!path)
    return Promise.resolve({ code: HelperExit.unavailable, stdout: "" });
  return new Promise((resolve, reject) => {
    const child = spawn(path, args, {
      stdio: ["pipe", "pipe", "pipe"],
      timeout: HELPER_TIMEOUT_MS,
    });
    const out: Array<Buffer> = [];
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const stdout = Buffer.concat(out);
      const text = stdout.toString("utf8");
      stdout.fill(0);
      if (err.trim()) log.info("[pond note-lock] helper said", err.trim());
      resolve({ code: code ?? HelperExit.failed, stdout: text });
    });
    child.stdin.end(input);
  });
}

export const {
  status: touchIdStatus,
  turnOn: turnOnTouchId,
  turnOff: turnOffTouchId,
  unlock: unlockWithTouchId,
} = createTouchId({
  platform: process.platform,
  helperAvailable: () => helperPath() !== null,
  runHelper,
  getSecret,
  setSecret,
  deleteSecret,
});
