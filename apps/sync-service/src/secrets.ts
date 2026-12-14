/** Tokens, codes and hashes, on Web Crypto so they run the same on Cloudflare and Node. */

const encoder = new TextEncoder();

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return hex(new Uint8Array(digest));
}

export async function hmacSha256(
  secret: string,
  text: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
  return hex(new Uint8Array(signature));
}

/** Compares two strings in time that depends only on their length. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

/** Six digits, drawn without bias. */
export function signInCode(): string {
  const limit = 4_294_000_000; // The largest multiple of 1,000,000 below 2^32.
  for (;;) {
    const [value = 0] = new Uint32Array(randomBytes(4).buffer);
    if (value < limit) return String(value % 1_000_000).padStart(6, "0");
  }
}

/** A device token. Only its SHA-256 is stored. */
export function deviceToken(): string {
  return `ps_${base64url(randomBytes(32))}`;
}

export function newId(): string {
  return hex(randomBytes(16));
}
