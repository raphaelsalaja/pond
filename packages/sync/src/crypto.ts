import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
} from "node:crypto";
import type { KdfParams, WrappedKey } from "./protocol";
import { KdfParamsSchema } from "./protocol";

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const RECOVERY_BYTES = 20;
const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * scrypt settings for new Libraries: N = 2^17, r = 8, p = 1, which takes 128 MiB. Electron's
 * BoringSSL has no Argon2, and scrypt is built into Node, Electron and Python alike.
 */
export const DEFAULT_KDF = { cost: 2 ** 17, blockSize: 8, parallelization: 1 };

/** The keys every sealed object and chunk id is made with, all derived from one Library key. */
export interface LibraryKeys {
  libraryKey: Uint8Array;
  chunkSealKey: Uint8Array;
  chunkIdKey: Uint8Array;
  logSealKey: Uint8Array;
}

/** Thrown when a password or recovery code doesn't open the Library key. */
export class WrongSecretError extends Error {
  constructor() {
    super("The password or recovery code doesn't match this Library.");
    this.name = "WrongSecretError";
  }
}

export function deriveLibraryKeys(libraryKey: Uint8Array): LibraryKeys {
  const derive = (purpose: string) =>
    new Uint8Array(
      hkdfSync(
        "sha256",
        libraryKey,
        new Uint8Array(0),
        `pond-sync/v1 ${purpose}`,
        KEY_BYTES,
      ),
    );
  return {
    libraryKey,
    chunkSealKey: derive("chunk-seal"),
    chunkIdKey: derive("chunk-id"),
    logSealKey: derive("log-seal"),
  };
}

export function newLibraryKey(): Uint8Array {
  return new Uint8Array(randomBytes(KEY_BYTES));
}

/**
 * AES-256-GCM. The box is `nonce (12) || ciphertext || tag (16)`, and `context`
 * is the authenticated data, so a box only opens at the key it was written for.
 */
export function seal(
  key: Uint8Array,
  plaintext: Uint8Array,
  context: string,
  nonce: Uint8Array = randomBytes(NONCE_BYTES),
): Uint8Array {
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return new Uint8Array(Buffer.concat([nonce, body, cipher.getAuthTag()]));
}

/** Throws `WrongSecretError` when the box was sealed with another key or context, or was changed. */
export function open(
  key: Uint8Array,
  box: Uint8Array,
  context: string,
): Uint8Array {
  if (box.byteLength < NONCE_BYTES + TAG_BYTES) throw new WrongSecretError();
  const nonce = box.subarray(0, NONCE_BYTES);
  const tag = box.subarray(box.byteLength - TAG_BYTES);
  const body = box.subarray(NONCE_BYTES, box.byteLength - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(tag);
  try {
    return new Uint8Array(
      Buffer.concat([decipher.update(body), decipher.final()]),
    );
  } catch {
    throw new WrongSecretError();
  }
}

/** Equal chunks get equal ids within one Library and unrelated ids across Libraries. */
export function chunkId(keys: LibraryKeys, chunk: Uint8Array): string {
  return createHmac("sha256", keys.chunkIdKey).update(chunk).digest("hex");
}

export function newKdfParams(
  settings: Omit<KdfParams, "algorithm" | "salt"> = DEFAULT_KDF,
): KdfParams {
  return {
    algorithm: "scrypt",
    salt: Buffer.from(randomBytes(16)).toString("base64"),
    ...settings,
  };
}

/** Passwords are compared as NFC text, so the same password typed on two systems matches. */
export function deriveWrappingKey(
  secret: string,
  params: KdfParams,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    /** Refuses settings that would take too much memory, even when they didn't come through `library.json`. A throw here rejects. */
    const { cost, blockSize, parallelization } = KdfParamsSchema.parse(params);
    scrypt(
      Buffer.from(secret.normalize("NFC"), "utf8"),
      Buffer.from(params.salt, "base64"),
      KEY_BYTES,
      {
        N: cost,
        r: blockSize,
        p: parallelization,
        /** Node refuses more than 32 MiB unless told; scrypt needs 128 × N × r × p bytes. */
        maxmem: 256 * cost * blockSize * parallelization,
      },
      (error, key) => {
        if (error) reject(error);
        else resolve(new Uint8Array(key));
      },
    );
  });
}

const WRAP_CONTEXT = "pond-sync/v1 library-key";

export async function wrapLibraryKey(
  libraryKey: Uint8Array,
  kind: WrappedKey["kind"],
  secret: string,
  params: KdfParams,
): Promise<WrappedKey> {
  const wrappingKey = await deriveWrappingKey(
    normalizeSecret(kind, secret),
    params,
  );
  const sealed = seal(wrappingKey, libraryKey, WRAP_CONTEXT);
  return { kind, kdf: params, sealed: Buffer.from(sealed).toString("base64") };
}

export async function unwrapLibraryKey(
  wrapped: WrappedKey,
  secret: string,
): Promise<Uint8Array> {
  const wrappingKey = await deriveWrappingKey(
    normalizeSecret(wrapped.kind, secret),
    wrapped.kdf,
  );
  return open(wrappingKey, Buffer.from(wrapped.sealed, "base64"), WRAP_CONTEXT);
}

/** 32 characters of Crockford base32 in groups of four, such as `7K2M-…`. */
export function newRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += RECOVERY_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)?.join("-") ?? out;
}

/** Recovery codes ignore case, dashes and spaces, and read O as 0 and I or L as 1. */
function normalizeSecret(kind: WrappedKey["kind"], secret: string): string {
  if (kind === "password") return secret;
  return secret
    .toUpperCase()
    .replaceAll(/[\s-]/g, "")
    .replaceAll("O", "0")
    .replaceAll(/[IL]/g, "1");
}
