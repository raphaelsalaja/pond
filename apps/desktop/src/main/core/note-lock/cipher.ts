import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Every locked-Note format so far. Bumped only when a sealed value changes shape. */
export const FORMAT_VERSION = 1;

export function encode(bytes: Buffer): string {
  return bytes.toString("base64url");
}

export function decode(text: string): Buffer {
  return Buffer.from(text, "base64url");
}

/** Binds each sealed value to the format, what it is and which Library key it belongs to. */
export function associatedData(...parts: Array<string>): Buffer {
  return Buffer.from(["pond-lock", String(FORMAT_VERSION), ...parts].join("/"));
}

interface SealedValue {
  nonce: string;
  ciphertext: string;
}

/** AES-256-GCM with a random 96-bit nonce; the 128-bit tag is appended to the ciphertext. */
export function seal(key: Buffer, plaintext: Buffer, aad: Buffer): SealedValue {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    nonce: encode(nonce),
    ciphertext: encode(Buffer.concat([body, cipher.getAuthTag()])),
  };
}

/** Returns null when authentication fails, never a partial plaintext. */
export function open(
  key: Buffer,
  nonce: string,
  ciphertext: string,
  aad: Buffer,
): Buffer | null {
  const iv = decode(nonce);
  const sealed = decode(ciphertext);
  if (iv.length !== NONCE_BYTES || sealed.length < TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}
