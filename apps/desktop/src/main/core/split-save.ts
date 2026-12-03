import { rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { saves } from "@pond/schema/db";
import type { NewSave, Save, SaveFile } from "@pond/schema/db";
import type { ActorKind, Transaction } from "@pond/schema/tx";
import { and, eq, inArray } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { z } from "zod";
import type { OkResult } from "../../shared/query-contracts-shared";
import { getDb } from "../db";
import { writeSaveInfo } from "../lib/library";
import { saveDir } from "../paths";
import { executeBatch, withMutationScope } from "./executor";
import { folderIdsForSave } from "./folder-memberships";
import { assignSaveFolders } from "./folders";
import { runLibraryTransfer } from "./library-transfers";
import { persistSave } from "./persist-save";
import { writeAsSaveWorker } from "./pipeline/save-writer";
import { readSave } from "./pipeline/workers/apply";
import { analyzeSaveColors } from "./save-colors";
import { ensureSaveThumbnail } from "./save-thumbnail";
import {
  buildOriginalPatch,
  buildSlideRows,
  planSaveSplit,
  slideSourceIds,
} from "./split-save-plan";
import type { OriginalSplitPatch } from "./split-save-plan";
import { prepareTagRegistryUpdates } from "./tags";
import { hasUserTitle, setUserTitleLock } from "./user-metadata";

export interface SplitSaveRuntime {
  read(id: string): Promise<Save | null>;
  findSlide(row: NewSave): Promise<string | null>;
  create(row: NewSave, actor: ActorKind, reason: string): Promise<void>;
  /** Copies the files into the slide save and marks it complete, returning how many landed. */
  copyFiles(
    from: string,
    to: string,
    files: ReadonlyArray<SaveFile>,
    reason: string,
  ): Promise<number>;
  copyMemberships(from: string, to: string): Promise<void>;
  discard(ids: ReadonlyArray<string>): Promise<void>;
  updateOriginal(
    id: string,
    split: OriginalSplitPatch,
    reason: string,
  ): Promise<void>;
  refresh(id: string): Promise<void>;
  newId: () => string;
}

export type SplitSaveResult =
  | { ok: true; created: Array<string> }
  | { ok: false; reason: "missing" | "single" };

const runtime: SplitSaveRuntime = {
  read: readSave,
  async findSlide(row) {
    const db = await getDb();
    const existing = db
      .select({ id: saves.id })
      .from(saves)
      .where(
        and(eq(saves.source, row.source), eq(saves.sourceId, row.sourceId)),
      )
      .get();
    return existing?.id ?? null;
  },
  async create(row, actor, reason) {
    const id = row.id ?? ulid();
    const tx: Transaction = {
      kind: "create",
      model: "save",
      id,
      data: { ...row, id },
      meta: { actor, actorReason: reason },
    };
    await executeBatch([
      ...(await prepareTagRegistryUpdates(row.tags ?? [])),
      tx,
    ]);
  },
  async copyFiles(from, to, files, reason) {
    const updated = await persistSave(
      to,
      { status: "complete", ingestCompletedAt: new Date() },
      {
        actorReason: reason,
        newFiles: files.map((file) => ({
          kind: file.kind,
          filename: file.path,
          sourcePath: join(saveDir(from), file.path),
          mimeType: file.mimeType ?? undefined,
          width: file.width ?? undefined,
          height: file.height ?? undefined,
          sourceUrl: file.sourceUrl ?? undefined,
        })),
        replaceFilesWithKind: [...new Set(files.map((file) => file.kind))],
      },
    );
    const kinds = new Set(files.map((file) => file.kind));
    return (updated?.files ?? []).filter((file) => kinds.has(file.kind)).length;
  },
  async copyMemberships(from, to) {
    const folderIds = await folderIdsForSave(from);
    if (folderIds.length > 0) {
      await assignSaveFolders([{ saveId: to, folderIds }], false);
    }
    if (hasUserTitle(from)) {
      setUserTitleLock(to, true);
    }
    const updated = await readSave(to);
    if (updated) await writeSaveInfo(updated);
  },
  async discard(ids) {
    const rows = (await Promise.all(ids.map(readSave))).filter(
      (row): row is Save => row !== null,
    );
    if (rows.length === 0) return;
    await executeBatch(
      rows.map((row) => ({
        kind: "purge",
        model: "save",
        id: row.id,
        before: row,
        meta: { actor: "system", actorReason: "split-save:rollback" },
      })),
    );
  },
  async updateOriginal(id, { patch, removed }, reason) {
    await persistSave(id, patch, { actorReason: reason, writeInfo: true });
    const dir = resolve(saveDir(id));
    for (const file of removed) {
      const path = resolve(dir, file.path);
      if (!path.startsWith(`${dir}${sep}`)) {
        continue;
      }
      await rm(path, { force: true }).catch((cause: unknown) => {
        log.warn("[pond split] failed to remove moved file", path, cause);
      });
    }
  },
  async refresh(id) {
    const save = await readSave(id);
    if (!save) return;
    await ensureSaveThumbnail(id, save);
    const updated = await readSave(id);
    if (updated) await analyzeSaveColors(updated, false, "split-save:colors");
  },
  newId: ulid,
};

/** The pipeline splits a new post during finalize, while it's still ingesting. */
function splittableStatus(save: Save, actor: ActorKind): boolean {
  if (save.status === "complete") return true;
  return actor === "system" && save.status === "ingesting";
}

/** Copies every slide out before the original changes, so a failure leaves the original whole. */
export async function runSplitSave(
  id: string,
  actor: ActorKind,
  dependencies: SplitSaveRuntime,
): Promise<SplitSaveResult> {
  const reason = actor === "system" ? "split-save:import" : "split-save";
  const save = await dependencies.read(id);
  if (
    !save ||
    (save.deletedAt !== null && save.deletedAt !== undefined) ||
    !splittableStatus(save, actor)
  ) {
    return { ok: false, reason: "missing" };
  }
  const plan = planSaveSplit(save);
  if (!plan) return { ok: false, reason: "single" };
  const rows = buildSlideRows(save, plan, dependencies.newId);
  const created: Array<string> = [];
  const fresh: Array<string> = [];
  try {
    for (const [index, row] of rows.entries()) {
      const slide = plan.slides[index];
      if (!slide || !row.id) continue;
      const existing = await dependencies.findSlide(row);
      const slideId = existing ?? row.id;
      if (!existing) {
        await dependencies.create(row, actor, reason);
        fresh.push(slideId);
      }
      const copied = await dependencies.copyFiles(
        save.id,
        slideId,
        slide.files,
        reason,
      );
      if (copied < slide.files.length) {
        throw new Error(`Couldn't copy every file into ${slideId}.`);
      }
      await dependencies.copyMemberships(save.id, slideId);
      created.push(slideId);
    }
  } catch (error) {
    await dependencies.discard(fresh).catch((cause: unknown) => {
      log.warn("[pond split] failed to discard partial slides", cause);
    });
    throw error;
  }
  await dependencies.updateOriginal(
    save.id,
    buildOriginalPatch(save, plan),
    reason,
  );
  return { ok: true, created };
}

export async function splitSave(
  id: string,
  actor: ActorKind,
  dependencies: SplitSaveRuntime = runtime,
): Promise<SplitSaveResult> {
  const result = await runLibraryTransfer(() =>
    withMutationScope(() =>
      writeAsSaveWorker(id, () => runSplitSave(id, actor, dependencies)),
    ),
  );
  if (result.ok) void refreshAll([id, ...result.created], dependencies);
  return result;
}

/** Posts that have slides but were never narrowed to their own, read from the split index alone. */
async function unfinishedSplitPosts(): Promise<Array<string>> {
  const db = await getDb();
  return z
    .array(z.object({ id: z.string() }))
    .parse(
      db.$raw
        .prepare(
          `SELECT id FROM saves
          WHERE rowid IN (
            SELECT post.rowid
            FROM saves AS slide
            INNER JOIN saves AS post
              ON post.source = slide.source
              AND post.source_id = json_extract(slide.raw_slim, '$.split.sourceId')
            WHERE json_extract(slide.raw_slim, '$.split.sourceId') IS NOT NULL
            EXCEPT
            SELECT rowid FROM saves
            WHERE json_extract(raw_slim, '$.split.sourceId') IS NOT NULL
          )`,
        )
        .all(),
    )
    .map((row) => row.id);
}

/** A slide in Trash means someone already sorted out the copies, and finishing would move the post's media there. */
async function hasOnlyLiveSlides(save: Save): Promise<boolean> {
  const plan = planSaveSplit(save);
  if (!plan) return false;
  const db = await getDb();
  const slides = db
    .select({ deletedAt: saves.deletedAt })
    .from(saves)
    .where(
      and(
        eq(saves.source, save.source),
        inArray(saves.sourceId, slideSourceIds(plan)),
      ),
    )
    .all();
  return slides.length > 0 && slides.every((slide) => !slide.deletedAt);
}

/**
 * Finishes splits a crash stopped before the original was narrowed, which left its media in two Saves.
 * @remarks Runs while a Library opens, before transfers resume, so it skips the transfer gate. The reconciler drains it instead.
 */
export async function finishInterruptedSplits(): Promise<void> {
  for (const id of await unfinishedSplitPosts()) {
    try {
      const save = await readSave(id);
      /** An ingesting post splits again when its finalize task reruns. */
      if (save?.status !== "complete" || !(await hasOnlyLiveSlides(save))) {
        continue;
      }
      const result = await withMutationScope(() =>
        runSplitSave(id, "user", runtime),
      );
      if (!result.ok) continue;
      log.info("[pond split] finished interrupted split", id);
      await refreshAll([id, ...result.created], runtime);
    } catch (error) {
      log.warn("[pond split] failed to finish interrupted split", id, error);
    }
  }
}

/** Thumbnails and colors trail the split so finalize stays inside its watchdog. */
async function refreshAll(
  ids: ReadonlyArray<string>,
  dependencies: SplitSaveRuntime,
): Promise<void> {
  for (const saveId of ids) {
    await dependencies.refresh(saveId).catch((cause: unknown) => {
      log.warn("[pond split] failed to refresh split save", saveId, cause);
    });
  }
}

export async function splitSaves(
  ids: ReadonlyArray<string>,
): Promise<OkResult<{ split: number; created: number }>> {
  let split = 0;
  let created = 0;
  let failed = false;
  for (const id of ids) {
    const result = await splitSave(id, "user").catch((cause: unknown) => {
      log.warn("[pond split] split failed", id, cause);
      failed = true;
      return null;
    });
    if (!result?.ok) continue;
    split += 1;
    created += result.created.length;
  }
  if (split > 0) return { ok: true, split, created };
  return {
    ok: false,
    error: failed
      ? "Couldn't copy the files out of this Save. It's unchanged, so try again."
      : "These Saves have one image or video each.",
  };
}
