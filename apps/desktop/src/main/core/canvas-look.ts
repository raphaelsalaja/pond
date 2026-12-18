import { saves } from "@pond/schema/db";
import { inArray } from "drizzle-orm";
import type { SaveLook } from "../../shared/canvas-saves";
import { getDb } from "../db";
import { imageAspect } from "./canvases";
import { getPrefs } from "./prefs";

/** How Saves land on a Canvas the board isn't showing, from Settings › Canvas and each image's stored size. */
export async function saveLookFor(
  saveIds: ReadonlyArray<string>,
): Promise<SaveLook> {
  const { canvas } = await getPrefs();
  const aspects = new Map<string, number>();
  if (canvas.originalAspect && saveIds.length) {
    const rows = (await getDb())
      .select({
        id: saves.id,
        width: saves.width,
        height: saves.height,
        rotate: saves.rotate,
      })
      .from(saves)
      .where(inArray(saves.id, [...saveIds]))
      .all();
    for (const row of rows) {
      const aspect = imageAspect(row);
      if (aspect) aspects.set(row.id, aspect);
    }
  }
  return {
    hideDetails: canvas.hideDetails,
    lockAspect: canvas.lockAspect,
    aspects,
  };
}
