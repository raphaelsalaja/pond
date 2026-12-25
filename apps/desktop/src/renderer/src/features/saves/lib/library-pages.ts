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
 * Every complete Save in the Library outside Trash, newest first, one page at a time from the main process.
 * @remarks Rows never enter the pool, so a caller that drops each page holds one page in memory, not the Library. They carry no `tasks`.
 */
export async function* librarySavePages(
  pageSize: number,
): AsyncGenerator<ReadonlyArray<Save>> {
  let cursor: { savedAt: number; id: string } | null = null;
  do {
    const page = SavePageSchema.parse(
      await window.pond.query("saves.listPage", {
        limit: pageSize,
        completeOnly: true,
        withoutTasks: true,
        ...(cursor && { cursor }),
      }),
    );
    yield page.rows.flatMap((row) => {
      const save = normalise(row);
      return save === null ? [] : [save];
    });
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
}

/** These Saves as the Library has them now, read without entering the pool. One that was deleted is left out. */
export async function readLibrarySaves(
  ids: ReadonlyArray<string>,
): Promise<ReadonlyArray<Save>> {
  const rows = SavePatchesSchema.parse(
    await window.pond.query("saves.getMany", { ids: [...ids] }),
  );
  return rows.flatMap((row) => {
    const save = normalise(row);
    return save === null ? [] : [save];
  });
}
