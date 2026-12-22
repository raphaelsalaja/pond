import { z } from "zod";

/** A picked collection an unfinished import still has to read. An empty cursor starts it from the top. */
export interface PendingCollection {
  id: string;
  cursor: string;
}

const PendingSchema = z
  .array(z.object({ id: z.string(), cursor: z.string() }))
  .catch([]);

export function formatCollectionResume(
  pending: ReadonlyArray<PendingCollection>,
): string {
  return JSON.stringify(pending);
}

export function parseCollectionResume(
  stored: string | undefined,
): Array<PendingCollection> {
  if (!stored) return [];
  try {
    return PendingSchema.parse(JSON.parse(stored));
  } catch {
    return [];
  }
}
