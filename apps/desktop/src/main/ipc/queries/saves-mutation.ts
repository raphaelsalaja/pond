import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import type { Transaction } from "@pond/schema/tx";
import { classifyLibraryFile } from "@shared/file-format";
import {
  DerivedStampsSchema,
  SavesDerivedPatchSchema,
} from "@shared/saves-contracts-shared";
import { decodeTextBytes } from "@shared/text-encoding";
import { eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import {
  DERIVED_TEXT_FIELDS,
  withoutAgentHeld,
} from "../../../shared/derived-text";
import { DUPLICATE_RELATIONS } from "../../../shared/duplicate-contracts";
import type { QueryResult } from "../../../shared/query-contracts";
import type { OkFailure } from "../../../shared/query-contracts-shared";
import {
  embeddingInputFingerprint,
  readEmbeddingInputSave,
} from "../../core/embedding-input";
import { executeBatch, withMutationScope } from "../../core/executor";
import { extractImageMetadata } from "../../core/image-metadata";
import { extractMediaMetadata } from "../../core/media-metadata";
import { mergeDuplicateSaves } from "../../core/merge-duplicates";
import { persistSave } from "../../core/persist-save";
import { retryFailedSaves } from "../../core/pipeline/enqueue";
import { skipSaves } from "../../core/pipeline/reconciler-client";
import { resumeStoppedSaves } from "../../core/pipeline/resume-stopped";
import { runEnsurePoster } from "../../core/pipeline/workers/ensure-poster";
import { runRenderTextCover } from "../../core/pipeline/workers/render-text-cover";
import {
  findSavesMissingVideo,
  queueVideoDownloads,
  removeVideos,
} from "../../core/refresh/video-downloads";
import { replaceSaveFile } from "../../core/replace-file";
import { readLibraryMedia } from "../../core/storage/library-media-storage";
import { recordForUndo } from "../../core/undo";
import { parseJsonVector, syncVec } from "../../core/vec-index";
import { getDb } from "../../db";
import { saveFile } from "../../paths";
import {
  FlagParam,
  NullableStringParam,
  query,
  StringListParam,
  StringParam,
} from "./params";
import type { QueryHandlerMap } from "./params";

async function analyzeSaveMetadata(
  row: Pick<Save, "id" | "files" | "metadataVersion">,
  force: boolean,
): Promise<boolean> {
  const file = row.files.find((entry) => {
    const mediaType = classifyLibraryFile(entry.path, entry.mimeType).mediaType;
    return ["image", "video", "audio"].includes(mediaType);
  });
  if (!file) return false;
  const mediaType = classifyLibraryFile(file.path, file.mimeType).mediaType;
  if (!force && row.metadataVersion === 1) return false;
  const path = saveFile(row.id, file.path);
  const metadata =
    mediaType === "image"
      ? await extractImageMetadata(path)
      : await extractMediaMetadata(path);
  if (Object.keys(metadata).length === 0) return false;
  await persistSave(
    row.id,
    { ...metadata, metadataVersion: 1 },
    {
      actorReason: force ? "metadata:reanalyze" : "metadata:backfill",
    },
  );
  return true;
}

const SAVE_NOT_FOUND: OkFailure = { ok: false, error: "Save not found." };

const SaveIdsParams = z.object({
  ids: z.array(StringParam).min(1).max(100_000),
});

const OptionalSourceParams = z.object({
  source: z.enum(EXTERNAL_SOURCE_IDS).optional(),
});

export const savesMutationQueries = {
  "saves.batchEditExtension": query(
    z.object({
      ids: z.array(StringParam).min(1).max(100_000),
      extension: z.string().trim().min(1).max(16),
    }),
    async (params) => {
      const { batchEditExtensions } =
        await import("../../core/batch-extensions");
      return batchEditExtensions(params);
    },
  ),
  async "saves.emptyTrash"() {
    const db = await getDb();
    const rows = await db
      .select()
      .from(saves)
      .where(isNotNull(saves.deletedAt));
    if (rows.length === 0) {
      return { ok: true, count: 0 };
    }
    const txs: Array<Transaction> = rows.map((row) => ({
      kind: "purge",
      model: "save",
      id: row.id,
      before: row,
      meta: { actor: "user", actorReason: "empty-trash" },
    }));
    await executeBatch(txs);
    for (const transaction of txs) recordForUndo(transaction);
    return { ok: true, count: txs.length };
  },

  async "saves.restoreAll"() {
    const db = await getDb();
    const rows = await db
      .select({ id: saves.id })
      .from(saves)
      .where(isNotNull(saves.deletedAt));
    if (rows.length === 0) {
      return { ok: true, count: 0 };
    }
    const txs: Array<Transaction> = rows.map((row) => ({
      kind: "untrash",
      model: "save",
      id: row.id,
      meta: { actor: "user", actorReason: "restore-all" },
    }));
    await executeBatch(txs);
    for (const transaction of txs) recordForUndo(transaction);
    return { ok: true, count: txs.length };
  },

  "saves.retryFailed": query(
    z.object({
      ids: z.array(z.coerce.string()).optional().catch(undefined),
    }),
    async (params) => {
      const requeued = await retryFailedSaves(params.ids?.filter(Boolean));
      return { ok: true as const, requeued };
    },
  ),

  "saves.skipIngest": query(
    z.object({
      ids: z.array(z.coerce.string()).min(1),
    }),
    async (params) => {
      const skipped = await skipSaves(params.ids.filter(Boolean));
      return { ok: true as const, skipped };
    },
  ),

  "saves.resumeIngest": query(
    z.object({
      ids: z.array(z.coerce.string()).min(1),
    }),
    async (params) => {
      const resumed = await resumeStoppedSaves(params.ids.filter(Boolean));
      return { ok: true as const, resumed };
    },
  ),

  "saves.setPhash": query(
    z.object({ id: StringParam, phash: NullableStringParam }),
    async (params): Promise<QueryResult<"saves.setPhash">> => {
      if (!params.id) return SAVE_NOT_FOUND;
      await persistSave(
        params.id,
        { phash: params.phash },
        { actorReason: "duplicates:phash" },
      );
      return { ok: true };
    },
  ),

  "saves.setEmbedding": query(
    z.object({
      id: StringParam,
      embedding: z
        .array(z.union([z.number(), z.nan()]))
        .nullable()
        .catch(null),
      embeddingModel: NullableStringParam,
      embeddingInput: NullableStringParam,
    }),
    async (params): Promise<QueryResult<"saves.setEmbedding">> => {
      if (!params.id) return SAVE_NOT_FOUND;
      const db = await getDb();
      const current = readEmbeddingInputSave(db, params.id);
      /** Text that changed while the vector was built leaves no input recorded, so the Save is embedded again. */
      const embeddingInput =
        current &&
        params.embeddingModel !== null &&
        params.embeddingInput === embeddingInputFingerprint(current)
          ? params.embeddingInput
          : null;
      /** A vector built before a Note was locked came from its words; one built since matches what the row holds now. */
      if (
        params.embedding !== null &&
        embeddingInput === null &&
        (await (
          await import("../../core/note-lock/locked-notes")
        ).isLockedNoteId(params.id))
      ) {
        return { ok: true, embeddingInput };
      }
      await db
        .update(saves)
        .set({
          embedding: params.embedding,
          embeddingModel: params.embeddingModel,
          embeddingInput,
        })
        .where(eq(saves.id, params.id));
      syncVec(
        db.$raw,
        "text",
        params.id,
        parseJsonVector(params.embedding),
        params.embeddingModel,
      );
      return { ok: true, embeddingInput };
    },
  ),

  "saves.patchDerived": query(
    z.object({
      id: StringParam,
      patch: SavesDerivedPatchSchema.catch({}),
      replaces: DerivedStampsSchema.optional(),
    }),
    async (params): Promise<QueryResult<"saves.patchDerived">> => {
      if (!params.id) {
        return SAVE_NOT_FOUND;
      }
      if (Object.keys(params.patch).length === 0) {
        return { ok: false, error: "Nothing to update." };
      }
      return withMutationScope(async () => {
        let patch = params.patch;
        /** A local model can finish after an agent has already written the result. */
        if (
          DERIVED_TEXT_FIELDS.some(
            ([text, model]) => text in patch || model in patch,
          )
        ) {
          const db = await getDb();
          const current = db
            .select({
              captionModel: saves.captionModel,
              ocrModel: saves.ocrModel,
              transcriptModel: saves.transcriptModel,
            })
            .from(saves)
            .where(eq(saves.id, params.id))
            .get();
          if (current)
            patch = withoutAgentHeld(patch, current, params.replaces);
          if (Object.keys(patch).length === 0) return { ok: true };
        }
        const updated = await persistSave(params.id, patch, {
          actorReason: "enrichment:derived",
        });
        if (!updated) return SAVE_NOT_FOUND;
        if (params.patch.clipEmbedding) {
          const db = await getDb();
          syncVec(
            db.$raw,
            "clip",
            params.id,
            parseJsonVector(params.patch.clipEmbedding),
            updated.clipModel,
          );
        }
        return { ok: true };
      });
    },
  ),

  async "saves.backfillColors"() {
    const db = await getDb();
    const rows = await db
      .select({
        id: saves.id,
        files: saves.files,
        coverIndex: saves.coverIndex,
        mediaType: saves.mediaType,
        dominantColors: saves.dominantColors,
        blurhash: saves.blurhash,
        phash: saves.phash,
      })
      .from(saves);
    const { analyzeSaveColors } = await import("../../core/save-colors");
    let updated = 0;
    for (const row of rows) if (await analyzeSaveColors(row, false)) updated++;
    return { ok: true as const, updated };
  },

  async "saves.backfillMetadata"() {
    const db = await getDb();
    const rows = await db
      .select({
        id: saves.id,
        files: saves.files,
        metadataVersion: saves.metadataVersion,
      })
      .from(saves);
    let updated = 0;
    for (const row of rows)
      if (await analyzeSaveMetadata(row, false)) updated++;
    return { ok: true as const, updated };
  },

  "saves.reanalyzeColors": query(
    z.object({ id: StringParam }),
    async ({ id }): Promise<QueryResult<"saves.reanalyzeColors">> => {
      const db = await getDb();
      const row = db.select().from(saves).where(eq(saves.id, id)).get();
      if (!row) return SAVE_NOT_FOUND;
      const { analyzeSaveColors } = await import("../../core/save-colors");
      const updated = await analyzeSaveColors(row, true);
      return updated
        ? { ok: true, updated }
        : { ok: false, error: "Couldn't read colors from this Save." };
    },
  ),

  "saves.setPrimaryColor": query(
    z.object({
      id: StringParam,
      color: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .nullable(),
    }),
    async ({ id, color }): Promise<QueryResult<"saves.setPrimaryColor">> => {
      const db = await getDb();
      const row = db.select().from(saves).where(eq(saves.id, id)).get();
      if (!row) return SAVE_NOT_FOUND;
      const primaryColor = color?.toLowerCase() ?? null;
      if (
        primaryColor &&
        !(row.dominantColors ?? []).some(
          (candidate) => candidate.toLowerCase() === primaryColor,
        )
      ) {
        return { ok: false, error: "Choose one of this Save's colors." };
      }
      await persistSave(
        id,
        { primaryColor },
        { actorReason: "color:set-primary" },
      );
      return { ok: true };
    },
  ),

  "saves.convertTextEncoding": query(
    z.object({ id: StringParam, fileIndex: z.number().int().nonnegative() }),
    async ({
      id,
      fileIndex,
    }): Promise<QueryResult<"saves.convertTextEncoding">> => {
      const db = await getDb();
      const row = db.select().from(saves).where(eq(saves.id, id)).get();
      const file = row?.files[fileIndex];
      if (
        !file ||
        classifyLibraryFile(file.path, file.mimeType).mediaType !== "text"
      ) {
        return { ok: false, error: "This Save has no text file." };
      }
      const bytes = await readLibraryMedia(saveFile(id, file.path));
      const decoded = decodeTextBytes(bytes);
      if (decoded.encoding === "utf8" && !decoded.hadBom) {
        return { ok: true, updated: false };
      }
      const directory = await mkdtemp(join(tmpdir(), "pond-text-"));
      const path = join(directory, basename(file.path));
      try {
        await writeFile(path, decoded.text, "utf8");
        const result = await replaceSaveFile({ id, sourcePath: path });
        return result.ok ? { ok: true, updated: true } : result;
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  ),

  "saves.readNote": query(z.object({ id: StringParam }), async ({ id }) =>
    (await import("../../core/note-file")).readNoteResult(id),
  ),

  "saves.writeNote": query(
    z.union([
      z.object({
        id: StringParam,
        markdown: z.string(),
        base: z
          .object({ revision: z.string().nullable(), markdown: z.string() })
          .optional(),
      }),
      z.object({ id: StringParam, source: z.string() }),
    ]),
    async (params) =>
      (await import("../../core/note-file")).writeNoteFrom(params),
  ),

  "saves.retitleNote": query(
    z.object({ id: StringParam, previous: NullableStringParam }),
    async ({ id, previous }) =>
      (await import("../../core/note-file")).retitleNoteResult(id, previous),
  ),

  "saves.addNoteFiles": query(
    z.union([
      z.object({ id: StringParam, paths: z.array(z.string()).min(1).max(50) }),
      z.object({ id: StringParam, clipboard: z.literal(true) }),
      z.object({ id: StringParam, screenshot: z.literal(true) }),
    ]),
    async (params) => {
      const { addNoteFilesFrom } = await import("../../core/note-file");
      return addNoteFilesFrom(params, async () => {
        const { readClipboardImage } = await import("./saves-import-clipboard");
        const image = await readClipboardImage();
        return image.isEmpty() ? null : image.toPNG();
      });
    },
  ),

  "saves.extractNote": query(
    z.object({
      sourceId: StringParam,
      markdown: z.string().min(1),
      assets: z
        .array(
          z.object({
            token: z.string().regex(/^pond-extract-[a-z0-9]+-\d+$/),
            href: z.string().min(1),
            path: z.string().min(1),
          }),
        )
        .max(500),
    }),
    async (params) =>
      (await import("../../core/note-extract")).extractNote(params),
  ),

  "saves.appendNote": query(
    z.object({
      sourceId: StringParam,
      targetId: StringParam,
      markdown: z.string().min(1),
      assets: z
        .array(
          z.object({
            token: z.string().regex(/^pond-extract-[a-z0-9]+-\d+$/),
            href: z.string().min(1),
            path: z.string().min(1),
          }),
        )
        .max(500),
    }),
    async (params) =>
      (await import("../../core/note-extract")).appendToNote(params),
  ),

  "saves.listNoteVersions": query(
    z.object({ id: StringParam }),
    async ({ id }) => {
      const { listNoteVersions } = await import("../../core/note-versions");
      return { ok: true, versions: await listNoteVersions(id) } as const;
    },
  ),

  "saves.readNoteVersion": query(
    z.object({ id: StringParam, name: StringParam }),
    async ({ id, name }) =>
      (await import("../../core/note-file")).readNoteVersionResult(id, name),
  ),

  "saves.restoreNoteVersion": query(
    z.object({ id: StringParam, name: StringParam }),
    async ({ id, name }) =>
      (await import("../../core/note-file")).restoreNoteVersion(id, name),
  ),

  "saves.noteLockStatus": query(z.object({}), async () =>
    (await import("../../core/note-lock/session")).noteLockStatus(),
  ),

  "saves.createLockPassword": query(
    z.object({ password: z.string().min(1).max(1024) }),
    async ({ password }) =>
      lockSessionResult(async () =>
        (await import("../../core/note-lock/session")).createLockPassword(
          password,
        ),
      ),
  ),

  "saves.unlockNotes": query(
    z.object({ password: z.string().min(1).max(1024) }),
    async ({ password }) =>
      lockSessionResult(async () =>
        (await import("../../core/note-lock/session")).unlockWithPassword(
          password,
        ),
      ),
  ),

  "saves.noteLockTouchId": query(z.object({}), async () =>
    (await import("../../core/note-lock/touch-id")).touchIdStatus(),
  ),

  "saves.unlockNotesWithTouchId": query(z.object({}), async () =>
    (await import("../../core/note-lock/touch-id")).unlockWithTouchId(),
  ),

  "saves.setNoteLockTouchId": query(
    z.object({ enabled: z.boolean() }),
    async ({ enabled }) => {
      const touchId = await import("../../core/note-lock/touch-id");
      return enabled ? touchId.turnOnTouchId() : touchId.turnOffTouchId();
    },
  ),

  "saves.lockNotesNow": query(z.object({}), async () => {
    (await import("../../core/note-lock/session")).lockNotesNow();
    return { ok: true } as const;
  }),

  "saves.lockNote": query(z.object({ id: StringParam }), async ({ id }) =>
    (await import("../../core/note-lock/lock-note")).lockNote(id),
  ),

  "saves.removeNoteLock": query(z.object({ id: StringParam }), async ({ id }) =>
    (await import("../../core/note-lock/lock-note")).removeNoteLock(id),
  ),

  "saves.regeneratePoster": query(
    z.object({ id: StringParam }),
    async ({ id }) => {
      await runEnsurePoster(id, { force: true });
      return { ok: true };
    },
  ),

  "saves.downloadVideo": query(SaveIdsParams, async ({ ids }) => ({
    ok: true as const,
    queued: await queueVideoDownloads(ids, { interactive: true }),
  })),

  "saves.removeVideo": query(SaveIdsParams, async ({ ids }) => ({
    ok: true as const,
    removed: await removeVideos(ids),
  })),

  "saves.missingVideoCount": query(
    OptionalSourceParams,
    async ({ source }) => ({
      count: (await findSavesMissingVideo(source)).length,
    }),
  ),

  "saves.downloadMissingVideos": query(
    OptionalSourceParams,
    async ({ source }) => ({
      ok: true as const,
      queued: await queueVideoDownloads(await findSavesMissingVideo(source), {
        interactive: false,
      }),
    }),
  ),

  "saves.ensureTextCover": query(
    z.object({ id: StringParam, force: FlagParam }),
    async (params) => {
      if (!params.id) return SAVE_NOT_FOUND;
      const captured = await runRenderTextCover(params.id, {
        force: params.force,
      });
      return { ok: true as const, captured };
    },
  ),

  "saves.findDuplicates": query(
    z.object({ ids: z.array(StringParam).max(100_000).optional() }),
    async ({ ids }) => {
      const { scanDuplicates } = await import("../../core/duplicates");
      return scanDuplicates({ ids });
    },
  ),

  "saves.duplicateIndexStatus": query(z.object({}), async () => {
    const { fingerprintIndexStatus } = await import("../../core/duplicates");
    return fingerprintIndexStatus((await getDb()).$raw);
  }),

  "saves.rebuildDuplicateIndex": query(z.object({}), async () => {
    const [{ rebuildAssetIndex }, { clearFingerprints }, worker] =
      await Promise.all([
        import("../../core/duplicates"),
        import("../../core/duplicates/fingerprints"),
        import("../../core/duplicates/fingerprint-worker"),
      ]);
    const sqlite = (await getDb()).$raw;
    const assets = sqlite.transaction(() => {
      clearFingerprints(sqlite);
      return rebuildAssetIndex(sqlite);
    })();
    worker.kickFingerprintWorker();
    return { ok: true as const, assets };
  }),

  "saves.dismissDuplicates": query(
    z.object({
      pairs: z
        .array(
          z.object({
            ids: z.tuple([StringParam, StringParam]),
            relation: z.enum(DUPLICATE_RELATIONS),
          }),
        )
        .min(1)
        .max(10_000),
    }),
    async ({ pairs }) => {
      const [{ addDismissals, readDismissals }, { syncSeparateRelations }] =
        await Promise.all([
          import("../../core/duplicates/dismissals"),
          import("../../core/relations/save-relations"),
        ]);
      const dismissed = addDismissals(pairs);
      syncSeparateRelations((await getDb()).$raw, readDismissals());
      return { ok: true as const, dismissed };
    },
  ),

  "saves.mergeDuplicates": query(
    z.object({ keepId: StringParam, ids: StringListParam }),
    async (params) => mergeDuplicateSaves(params),
  ),

  "saves.split": query(
    z.object({ ids: z.array(StringParam).min(1).max(1000) }),
    async ({ ids }) => {
      const { splitSaves } = await import("../../core/split-save");
      return splitSaves(ids);
    },
  ),
  "saves.group": query(
    z.object({ ids: z.array(StringParam).min(2).max(500) }),
    async ({ ids }) => {
      const { groupSaves } = await import("../../core/group-saves");
      return groupSaves(ids);
    },
  ),
  "saves.splittableCount": query(z.object({}), async () => {
    const { countSplittableSaves } = await import("../../core/split-all");
    return { count: await countSplittableSaves() };
  }),
  "saves.splitAll": query(z.object({}), async () => {
    const { startSplitAll } = await import("../../core/split-all");
    return startSplitAll();
  }),
  "saves.splitAllStatus": query(z.object({}), async () => {
    const { splitAllStatus } = await import("../../core/split-all");
    return splitAllStatus();
  }),
} satisfies QueryHandlerMap;

/** A wrong password or a damaged lock file is an answer for the person typing, not an error to log. */
async function lockSessionResult(
  run: () => Promise<void>,
): Promise<{ ok: true } | OkFailure> {
  try {
    await run();
    return { ok: true };
  } catch (error) {
    const { LockFileError, LockPasswordError } =
      await import("../../core/note-lock/library-key");
    if (
      error instanceof LockPasswordError ||
      error instanceof LockFileError ||
      error instanceof RangeError
    ) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}
