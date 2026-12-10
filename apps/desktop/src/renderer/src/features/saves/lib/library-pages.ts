import { z } from "zod";
import type { Save } from "@/features/saves/types";
import { normalise, SavePatchesSchema } from "./reconcile";

export const SavePageSchema = z.object({
  rows: SavePatchesSchema.catch([]),
  nextCursor: z
    .object({ savedAt: z.number(), id: z.string() })
    .nullish()
    .catch(null),
  total: z.number().nullish().catch(null),
});

/**
 * Every Save row in the Library, newest first, one page at a time from the main process.
 * @remarks Rows never enter the pool, so a caller that drops each page holds one page in memory, not the Library.
 */
export async function* librarySavePages(
  pageSize: number,
): AsyncGenerator<ReadonlyArray<Save>> {
  let cursor: { savedAt: number; id: string } | null = null;
  do {
    const page = SavePageSchema.parse(
      await window.pond.query(
        "saves.listPage",
        cursor ? { limit: pageSize, cursor } : { limit: pageSize },
      ),
    );
    yield page.rows.flatMap((row) => {
      const save = normalise(row);
      return save === null ? [] : [save];
    });
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
}
