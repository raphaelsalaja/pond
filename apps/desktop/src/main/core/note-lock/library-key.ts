import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import type { ScryptOptions } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { renameWithRetry } from "../../lib/rename-retry";
import {
  FORMAT_VERSION,
  associatedData,
  decode,
  encode,
  open,
  seal,
} from "./cipher";

/** The file at the Library root that holds the wrapped Library Lock Key. */
export const LOCK_FILE = "lock.json";

const KEY_BYTES = 32;
const SALT_BYTES = 16;
const KEY_ID_BYTES = 16;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** 128 MiB of memory per derivation: the OWASP floor for scrypt. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };

const MIB = 1024 * 1024;

/**
 * A lock file comes from wherever the Library syncs, so its scrypt cost is bounded as a whole:
 * at most twice the default's memory and four passes, about 8x the default's work at worst.
 */
const MIN_LOG_N = 14;
const MAX_MEMORY = 256 * MIB;
const MAX_P = 4;

/** Bytes scrypt needs, as OpenSSL and BoringSSL count them: 128·r·(N + p + 2). */
function scryptMemory({ N, r, p }: ScryptParams): number {
  return 128 * r * (N + p + 2);
}

const Base64Schema = z.string().regex(/^[A-Za-z0-9_-]+$/);

const ScryptSchema = z
  .object({
    name: z.literal("scrypt"),
    N: z
      .number()
      .int()
      .refine((n) => {
        const log = Math.log2(n);
        return Number.isInteger(log) && log >= MIN_LOG_N;
      }),
    r: z.number().int().min(1).max(32),
    p: z.number().int().min(1).max(MAX_P),
    salt: Base64Schema,
  })
  .refine(
    (params) =>
      128 * params.N * params.r <= MAX_MEMORY &&
      Math.log2(params.N) < 16 * params.r,
  );

/** Pond never writes a lock file it would refuse to read. */
function assertWritableParams(params: ScryptParams): void {
  const salt = "AAAAAAAAAAAAAAAAAAAAAA";
  if (!ScryptSchema.safeParse({ name: "scrypt", ...params, salt }).success) {
    throw new RangeError(
      "Those scrypt settings are outside what Pond accepts.",
    );
  }
}

const PasswordSlotSchema = z.object({
  kind: z.literal("password"),
  kdf: ScryptSchema,
  nonce: Base64Schema,
  wrappedKey: Base64Schema,
});

/** Unknown slot kinds are kept as they are, so a newer Pond's slots survive an older Pond's password change. */
const UnknownSlotSchema = z.looseObject({
  kind: z.string().refine((kind) => kind !== "password"),
});

const LockFileSchema = z.looseObject({
  version: z.literal(FORMAT_VERSION),
  keyId: Base64Schema,
  slots: z.array(z.union([PasswordSlotSchema, UnknownSlotSchema])).min(1),
});

type PasswordSlot = z.infer<typeof PasswordSlotSchema>;
type LockFile = z.infer<typeof LockFileSchema>;

/** The password does not open this Library's lock, or the lock file was changed. */
export class LockPasswordError extends Error {
  constructor() {
    super("That password doesn't unlock this Library's locked Notes.");
    this.name = "LockPasswordError";
  }
}

/** The lock file is missing, damaged or from a newer Pond. */
export class LockFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LockFileError";
  }
}

/** The Library Lock Key in memory. Close it when the unlock session ends so its bytes are wiped. */
export class LibraryKey {
  readonly id: string;
  #bytes: Buffer | null;

  constructor(id: string, bytes: Buffer) {
    if (bytes.length !== KEY_BYTES) {
      throw new RangeError(`A Library Lock Key is ${KEY_BYTES} bytes.`);
    }
    this.id = id;
    this.#bytes = Buffer.from(bytes);
  }

  get closed(): boolean {
    return this.#bytes === null;
  }

  /** The raw key. Callers must not keep or copy it past the unlock session. */
  material(): Buffer {
    if (!this.#bytes) throw new Error("This Library Lock Key was closed.");
    return this.#bytes;
  }

  close(): void {
    this.#bytes?.fill(0);
    this.#bytes = null;
  }
}

/** The same password typed on macOS (often NFD) and Windows or Linux (NFC) must derive the same key. */
function passwordBytes(password: string): Buffer {
  if (password.length === 0) {
    throw new RangeError("A Lock Password can't be empty.");
  }
  return Buffer.from(password.normalize("NFC"), "utf8");
}

function deriveKek(
  password: string,
  salt: Buffer,
  params: ScryptParams,
): Promise<Buffer> {
  const options: ScryptOptions = {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: scryptMemory(params) + MIB,
  };
  const secret = passwordBytes(password);
  return new Promise((resolve, reject) => {
    scryptCallback(secret, salt, KEY_BYTES, options, (error, key) => {
      secret.fill(0);
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function passwordSlot(
  keyId: string,
  libraryKey: Buffer,
  password: string,
  params: ScryptParams,
): Promise<PasswordSlot> {
  assertWritableParams(params);
  const salt = randomBytes(SALT_BYTES);
  const kek = await deriveKek(password, salt, params);
  try {
    const { nonce, ciphertext } = seal(
      kek,
      libraryKey,
      associatedData("library-key", keyId),
    );
    return {
      kind: "password",
      kdf: { name: "scrypt", ...params, salt: encode(salt) },
      nonce,
      wrappedKey: ciphertext,
    };
  } finally {
    kek.fill(0);
  }
}

function isPasswordSlot(slot: LockFile["slots"][number]): slot is PasswordSlot {
  return PasswordSlotSchema.safeParse(slot).success;
}

/** Reads the Library's lock file. Null means the Library has never locked a Note. */
export async function readLockFile(root: string): Promise<LockFile | null> {
  let text: string;
  try {
    text = await readFile(join(root, LOCK_FILE), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LockFileError("This Library's lock file is damaged.");
  }
  const version = z.looseObject({ version: z.number() }).safeParse(json);
  if (version.success && version.data.version > FORMAT_VERSION) {
    throw new LockFileError(
      "This Library's locked Notes need a newer version of Pond.",
    );
  }
  const parsed = LockFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new LockFileError("This Library's lock file is damaged.");
  }
  return parsed.data;
}

async function writeLockFile(root: string, lock: LockFile): Promise<void> {
  const file = join(root, LOCK_FILE);
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(lock, null, 2)}\n`, {
      mode: 0o600,
    });
    await renameWithRetry(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Creates the Library's lock with a new random key. Refuses when the Library already has one. */
export async function createLibraryLock(
  root: string,
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<LibraryKey> {
  if (await readLockFile(root)) {
    throw new LockFileError("This Library already has a Lock Password.");
  }
  const keyId = encode(randomBytes(KEY_ID_BYTES));
  const bytes = randomBytes(KEY_BYTES);
  try {
    const slot = await passwordSlot(keyId, bytes, password, params);
    await writeLockFile(root, {
      version: FORMAT_VERSION,
      keyId,
      slots: [slot],
    });
    return new LibraryKey(keyId, bytes);
  } finally {
    bytes.fill(0);
  }
}

async function unlockLock(
  lock: LockFile,
  password: string,
): Promise<LibraryKey> {
  const slot = lock.slots.find(isPasswordSlot);
  if (!slot) throw new LockFileError("This Library's lock file is damaged.");
  const { salt, name: _name, ...params } = slot.kdf;
  const kek = await deriveKek(password, decode(salt), params);
  try {
    const bytes = open(
      kek,
      slot.nonce,
      slot.wrappedKey,
      associatedData("library-key", lock.keyId),
    );
    if (!bytes || bytes.length !== KEY_BYTES) throw new LockPasswordError();
    try {
      return new LibraryKey(lock.keyId, bytes);
    } finally {
      bytes.fill(0);
    }
  } finally {
    kek.fill(0);
  }
}

/** Opens the Library Lock Key with the Lock Password, on this or any other machine. */
export async function unlockLibrary(
  root: string,
  password: string,
): Promise<LibraryKey> {
  const lock = await readLockFile(root);
  if (!lock) {
    throw new LockFileError("This Library has no Lock Password yet.");
  }
  return unlockLock(lock, password);
}

/** Rewraps the same Library Lock Key under a new password. Locked Notes are not rewritten. */
export async function changeLockPassword(
  root: string,
  current: string,
  next: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<void> {
  const lock = await readLockFile(root);
  if (!lock) {
    throw new LockFileError("This Library has no Lock Password yet.");
  }
  const key = await unlockLock(lock, current);
  try {
    const slot = await passwordSlot(lock.keyId, key.material(), next, params);
    await writeLockFile(root, {
      ...lock,
      slots: [slot, ...lock.slots.filter((entry) => !isPasswordSlot(entry))],
    });
  } finally {
    key.close();
  }
}
