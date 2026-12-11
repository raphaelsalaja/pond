import { stat } from "node:fs/promises";

/** A file that is gone or unreadable has no size. */
export async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}
