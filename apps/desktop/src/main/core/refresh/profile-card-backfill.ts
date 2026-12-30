import { saves } from "@pond/schema/db";
import type { SaveFile } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import { profileCardFromSave } from "@shared/profile-card";
import { THUMBNAIL_DARK_KIND, THUMBNAIL_KIND } from "@shared/save-file-names";
import {
  coverVersionFor,
  textCoverVersionFromRawJson,
} from "@shared/text-card";
import { and, eq, isNull, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import type { Db } from "../../db";
import { getDb } from "../../db";
import { runRenderTextCover } from "../pipeline/workers/render-text-cover";

interface ProfileCardBackfillRuntime {
  getDb: () => Promise<Db>;
  renderCover: (saveId: string) => Promise<number>;
}

const defaultRuntime: ProfileCardBackfillRuntime = {
  getDb,
  renderCover: (saveId) => runRenderTextCover(saveId),
};

/** A card whose avatar isn't on disk keeps its old render, because the remote URL may have expired and the picture would be lost. */
function needsProfileCardRender(save: {
  url: string;
  rawJson: RawJson | null;
  files: ReadonlyArray<SaveFile> | null;
}): boolean {
  const profile = profileCardFromSave(save);
  if (!profile) return false;
  if (
    textCoverVersionFromRawJson(save.rawJson) >= coverVersionFor(save.rawJson)
  ) {
    return false;
  }
  const files = save.files ?? [];
  /** A thumbnail the person set replaces both generated cards with one file. */
  const generated = [THUMBNAIL_KIND, THUMBNAIL_DARK_KIND].every((kind) =>
    files.some((file) => file.kind === kind),
  );
  if (!generated) return false;
  return !profile.avatarUrl || files.some((file) => file.kind === "avatar");
}

/** Re-renders profile cards drawn by an older version of the card. */
export async function startProfileCardBackfill(
  runtime: ProfileCardBackfillRuntime = defaultRuntime,
): Promise<{ ok: true; rendered: number }> {
  const db = await runtime.getDb();
  const rows = db
    .select({
      id: saves.id,
      url: saves.url,
      rawJson: saves.rawJson,
      files: saves.files,
    })
    .from(saves)
    .where(
      and(
        eq(saves.status, "complete"),
        isNull(saves.deletedAt),
        sql`json_extract(${saves.rawSlim}, '$.capture.extras.profile') is not null`,
      ),
    )
    .all();

  let rendered = 0;
  for (const row of rows) {
    if (!needsProfileCardRender(row)) continue;
    /** Another Library opened. The Saves left are not in it. */
    if (!db.$raw.open) break;
    try {
      if ((await runtime.renderCover(row.id)) > 0) rendered += 1;
    } catch (error) {
      log.warn("[pond profile-card-backfill] failed", row.id, error);
    }
  }
  if (rendered > 0) log.info("[pond profile-card-backfill] done", { rendered });
  return { ok: true, rendered };
}
