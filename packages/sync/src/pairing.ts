/**
 * A pairing link carries everything a new device needs to open a synced Library: the bucket,
 * its keys and the unlocked Library key. A computer shows it as a QR code, and the phone that
 * scans it connects without typing anything. Anyone holding the link can read the Library.
 */
import { z } from "zod";

const PAIRING_PREFIX = "pond://pair?c=";

const PairingSchema = z.object({
  v: z.literal(1),
  /** Empty for Amazon S3. */
  endpoint: z.string(),
  region: z.string().min(1),
  bucket: z.string().min(1),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  /** The Library's id, which `library.json` must match. */
  libraryId: z.string().min(1),
  /** The unlocked Library key, base64. */
  libraryKey: z.string().min(1),
});

export type Pairing = Omit<z.infer<typeof PairingSchema>, "v">;

/** `pond://pair?c=` and the pairing as base64url JSON. */
export function pairingLink(pairing: Pairing): string {
  const body = JSON.stringify({ v: 1, ...pairing });
  return `${PAIRING_PREFIX}${Buffer.from(body, "utf8").toString("base64url")}`;
}

/** Reads a pairing link back, or null when it isn't one this version understands. */
export function readPairingLink(link: string): Pairing | null {
  if (!link.startsWith(PAIRING_PREFIX)) return null;
  try {
    const body = Buffer.from(link.slice(PAIRING_PREFIX.length), "base64url");
    const parsed = PairingSchema.safeParse(JSON.parse(body.toString("utf8")));
    if (!parsed.success) return null;
    const { v: _version, ...pairing } = parsed.data;
    return pairing;
  } catch {
    return null;
  }
}
