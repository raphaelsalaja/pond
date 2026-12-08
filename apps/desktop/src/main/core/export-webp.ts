import type { QueryResult } from "../../shared/query-contracts";

export interface WebpExportDeps {
  /** The Save's first image file `sharp` can read, or null when it has none. */
  resolveSource(id: string): Promise<string | null>;
  /** The folder the user picked, or null when they cancelled. */
  pickFolder(): Promise<string | null>;
  convert(path: string): Promise<Buffer>;
  write(dir: string, name: string, bytes: Buffer): Promise<void>;
  onFailure?(id: string, reason: string): void;
}

/**
 * Exports each Save's image as WebP. Saves with no convertible image, such as
 * Notes, are skipped before the folder is asked for; an export that writes
 * nothing is a failure, never a silent success.
 */
export async function exportSavesAsWebp(
  ids: ReadonlyArray<string>,
  deps: WebpExportDeps,
): Promise<QueryResult<"saves.exportWebp">> {
  if (ids.length === 0) {
    return { ok: false, error: "Choose Saves to export." };
  }
  const sources: Array<{ id: string; path: string }> = [];
  for (const id of ids) {
    const path = await deps.resolveSource(id);
    if (path) sources.push({ id, path });
  }
  if (sources.length === 0) {
    return {
      ok: false,
      error:
        ids.length === 1
          ? "This Save has no image to export as WebP."
          : "These Saves have no images to export as WebP.",
    };
  }
  const dir = await deps.pickFolder();
  if (!dir) return { ok: false, reason: "cancelled" };

  let exported = 0;
  let failed = 0;
  for (const { id, path } of sources) {
    try {
      await deps.write(dir, `${id}.webp`, await deps.convert(path));
      exported += 1;
    } catch (error) {
      failed += 1;
      deps.onFailure?.(
        id,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  if (exported === 0) {
    return {
      ok: false,
      error:
        sources.length === 1
          ? "Couldn't export this image as WebP."
          : "Couldn't export these images as WebP.",
    };
  }
  return {
    ok: true,
    exported,
    failed,
    skipped: ids.length - sources.length,
    dir,
  };
}
