import { createHash } from "node:crypto";

/**
 * The `info.json` text the index last reflected, by file path, as a SHA-256.
 * Reconcile records what it applied, and Pond's own writes record what they wrote
 * when the file they replaced was already known. A file whose hash differs came
 * from somewhere else, such as another Mac through iCloud Drive.
 */
const indexed = new Map<string, string>();

export function hashInfoText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function rememberIndexedInfo(path: string, hash: string): void {
  indexed.set(path, hash);
}

export function forgetIndexedInfo(path: string): void {
  indexed.delete(path);
}

export function indexedInfoHash(path: string): string | undefined {
  return indexed.get(path);
}

/** True when the text on disk differs from what the index last reflected. A path the ledger hasn't seen yet is not foreign. */
export function isForeignInfo(path: string, text: string): boolean {
  const known = indexed.get(path);
  return known !== undefined && known !== hashInfoText(text);
}

/**
 * Records a write Pond made. When the replaced text was foreign, the ledger keeps
 * the older hash so reconcile still reads the merged file into the index.
 */
export function recordInfoWrite(
  path: string,
  before: string | null,
  written: string,
): void {
  if (before !== null && isForeignInfo(path, before)) return;
  indexed.set(path, hashInfoText(written));
}
