import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { saves, syncActions } from "@pond/schema/db";
import type { Save, SaveFile } from "@pond/schema/db";
import { and, eq, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  isLockedNote,
  LOCKED_NOTE_FILE,
  LOCKED_NOTE_KIND,
  LOCKED_NOTE_MIME_TYPE,
  lockedNoteFileIndex,
} from "../../../shared/locked-note";
import {
  isMarkdownPath,
  NOTE_FILE,
  NOTE_MIME_TYPE,
  splitNoteDocument,
} from "../../../shared/note-document";
import { isNoteSaveRow } from "../../../shared/note-saves";
import type { OkResult } from "../../../shared/query-contracts-shared";
import {
  isAuxiliaryKind,
  isThumbnailKind,
} from "../../../shared/save-file-names";
import { decodeTextBytes } from "../../../shared/text-encoding";
import { getDb } from "../../db";
import { INFO_FILE } from "../../lib/library-format";
import { saveDir, saveFile, thumbnailCacheRoot } from "../../paths";
import { readEnrichmentSidecar } from "../enrichment-sidecar";
import { serialized } from "../note-file";
import { lockedNoteWhere } from "../note-saves";
import { prepareNoteVersions } from "../note-versions";
import { persistSave } from "../persist-save";
import {
  discardTextCover,
  runRenderTextCover,
} from "../pipeline/workers/render-text-cover";
import { readLibraryMedia } from "../storage/library-media-storage";
import { removeLibraryTextVector } from "../text-embedding/library-vector";
import { thumbnailSaveDirName } from "../thumbnail-cache";
import { syncVec } from "../vec-index";
import {
  openNote,
  parseSealedNote,
  sealNote,
  serializeSealedNote,
} from "./note-envelope";
import { currentLibraryKey } from "./session";

const CLOSED = "Unlock locked Notes with the Lock Password first.";

const InfoText = z.object({ description: z.string().nullish() });

/**
 * Fields that hold a Note's words or something made from them. Locking
 * empties them; the body lives only in the sealed file from then on.
 */
const BODY_DERIVED: Partial<Save> = {
  description: null,
  embedding: null,
  embeddingModel: null,
  embeddingInput: null,
  suggestedTags: null,
  suggestedTagsModel: null,
  caption: null,
  captionModel: null,
  ocrText: null,
  ocrModel: null,
  transcript: null,
  transcriptModel: null,
};

/** Keys the change log may hold a Note's words under. */
const LOGGED_BODY_KEYS = [
  "$.description",
  "$.embedding",
  "$.embeddingInput",
  "$.suggestedTags",
  "$.caption",
  "$.ocrText",
  "$.transcript",
];

async function loadRow(id: string): Promise<Save | null> {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.id, id)).get() ?? null;
}

/** Why a Save can't be locked, or null when it can. */
function lockRefusal(row: Save | null): string | null {
  if (!row || row.deletedAt) return "This Note is no longer in the Library.";
  if (row.source !== "local" || !isNoteSaveRow(row)) {
    return "Only Notes you wrote in Pond can be locked.";
  }
  if (isLockedNote(row)) return "This Note is already locked.";
  /** Images and files beside the text would stay readable, so a Note that has them isn't locked at all. */
  const others = row.files.filter(
    (file) => !isAuxiliaryKind(file.kind) && !isMarkdownPath(file.path),
  );
  const markdown = row.files.filter(
    (file) => !isAuxiliaryKind(file.kind) && isMarkdownPath(file.path),
  );
  if (others.length > 0) {
    return "Notes with images or files can't be locked yet.";
  }
  if (markdown.length > 1) return "This Note has more than one text file.";
  return null;
}

/** The covers made from the Note's text. A cover the user picked isn't made from it, so it stays. */
function generatedCovers(row: Save): Array<SaveFile["kind"]> {
  const kinds = new Set(
    row.files
      .filter((file) => isThumbnailKind(file.kind) && !file.custom)
      .map((file) => file.kind),
  );
  return [...kinds];
}

/** Drops the Note's words from the change log, where each edit kept the description it replaced. */
async function forgetLoggedText(id: string): Promise<void> {
  const db = await getDb();
  const paths = sql.join(
    LOGGED_BODY_KEYS.map((key) => sql`${key}`),
    sql`, `,
  );
  db.update(syncActions)
    .set({
      data: sql`case when json_valid(${syncActions.data}) then json_remove(${syncActions.data}, ${paths}) else ${syncActions.data} end`,
      prevData: sql`case when json_valid(${syncActions.prevData}) then json_remove(${syncActions.prevData}, ${paths}) else ${syncActions.prevData} end`,
    })
    .where(and(eq(syncActions.modelName, "save"), eq(syncActions.modelId, id)))
    .run();
}

/** Removes the text vector and the change log's copies of the old text. */
async function forgetDerivedText(id: string): Promise<void> {
  const db = await getDb();
  syncVec(db.$raw, "text", id, null, null);
  await forgetLoggedText(id);
}

async function clearCachedThumbnails(id: string): Promise<void> {
  await rm(join(thumbnailCacheRoot(), thumbnailSaveDirName(id)), {
    recursive: true,
    force: true,
  }).catch((cause: unknown) => {
    log.warn("[pond note-lock] couldn't clear cached thumbnails", id, cause);
  });
}

/**
 * Draws the cover again from what the row holds now. A render that started
 * earlier read the old text, so it is thrown away first; if no new cover is
 * drawn, any cover it left behind is removed.
 */
async function redrawCover(id: string, actorReason: string): Promise<void> {
  await discardTextCover(id);
  const drawn = await runRenderTextCover(id, { force: true }).catch(
    (cause: unknown) => {
      log.warn("[pond note-lock] couldn't redraw the cover", id, cause);
      return 0;
    },
  );
  if (drawn === 0) {
    const row = await loadRow(id);
    const stale = row ? generatedCovers(row) : [];
    if (stale.length > 0) {
      await persistSave(id, {}, { actorReason, replaceFilesWithKind: stale });
    }
  }
  await clearCachedThumbnails(id);
}

/** Deletes the plain copy `persistSave` was meant to remove. Throws when it can't, for example while another app holds it open. */
async function removePlainCopy(id: string, path: string): Promise<void> {
  await rm(saveFile(id, path), { force: true });
}

const PLAIN_COPY_LEFT =
  "This Note is locked, but Pond couldn't delete its plain copy. Close any app that has it open. Pond tries again when it next starts.";

/**
 * Locks a Note: its text, and every version of it, is sealed with the
 * Library Lock Key, and the plaintext file, the search text, the vector and
 * the cover drawn from it are removed. Needs an open unlock session.
 */
export function lockNote(id: string): Promise<OkResult> {
  return serialized(id, async (): Promise<OkResult> => {
    const key = currentLibraryKey();
    if (!key) return { ok: false, error: CLOSED };
    const row = await loadRow(id);
    const refusal = lockRefusal(row);
    if (refusal || !row) {
      return { ok: false, error: refusal ?? "This Note can't be locked." };
    }
    const file = row.files.find(
      (entry) => !isAuxiliaryKind(entry.kind) && isMarkdownPath(entry.path),
    );
    let text: string;
    if (file) {
      const bytes = await readLibraryMedia(saveFile(id, file.path)).catch(
        () => null,
      );
      if (!bytes) {
        return { ok: false, error: "Pond couldn't read this Note's file." };
      }
      text = decodeTextBytes(bytes).text;
    } else {
      const body = row.description?.trim() ?? "";
      text = body ? `${body}\n` : "";
    }

    const sealed = sealNote(key, id, text);
    /** History first: if that fails, the Note is still a plain Note with some sealed versions that open while unlocked. */
    const sealVersions = await prepareNoteVersions(id, true, (version) =>
      serializeSealedNote(sealNote(key, id, version, sealed)),
    );
    await sealVersions();
    /** The plaintext file goes, and so do covers drawn from its text. */
    const replaced = [...(file ? [file.kind] : []), ...generatedCovers(row)];
    const updated = await persistSave(id, BODY_DERIVED, {
      actorReason: "user:lock-note",
      writeInfo: true,
      newFiles: [
        {
          kind: LOCKED_NOTE_KIND,
          filename: LOCKED_NOTE_FILE,
          bytes: Buffer.from(serializeSealedNote(sealed), "utf8"),
          mimeType: LOCKED_NOTE_MIME_TYPE,
        },
      ],
      replaceFilesWithKind: replaced,
    });
    /** The vector other computers would reuse was built from the Note's words. */
    await removeLibraryTextVector(row);
    if (!updated || !isLockedNote(updated)) {
      return { ok: false, error: "Couldn't lock this Note." };
    }
    await forgetDerivedText(id);
    await redrawCover(id, "user:lock-note");
    if (file) {
      const removed = await removePlainCopy(id, file.path).then(
        () => true,
        (cause: unknown) => {
          log.warn("[pond note-lock] plain copy left behind", id, cause);
          return false;
        },
      );
      if (!removed) return { ok: false, error: PLAIN_COPY_LEFT };
    }
    return { ok: true };
  });
}

/**
 * Takes the lock off a Note: its text goes back to a plain `note.md`, and its
 * versions back to Markdown. Needs an open unlock session.
 */
export function removeNoteLock(id: string): Promise<OkResult> {
  return serialized(id, async (): Promise<OkResult> => {
    const key = currentLibraryKey();
    if (!key) return { ok: false, error: CLOSED };
    const row = await loadRow(id);
    if (!row || row.deletedAt) {
      return { ok: false, error: "This Note is no longer in the Library." };
    }
    const file = row.files[lockedNoteFileIndex(row)];
    if (!file) return { ok: false, error: "This Note isn't locked." };
    let text: string;
    let openVersions: () => Promise<void>;
    try {
      const bytes = await readLibraryMedia(saveFile(id, file.path));
      text = openNote(key, id, parseSealedNote(bytes.toString("utf8")));
      /** Every version opens in memory now, but reaches disk only once the Note itself is plain again. */
      openVersions = await prepareNoteVersions(id, false, (version) =>
        openNote(key, id, parseSealedNote(version)),
      );
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Pond couldn't open this locked Note.",
      };
    }
    const description = splitNoteDocument(text, row.title).body.trim() || null;
    const updated = await persistSave(
      id,
      { description },
      {
        actorReason: "user:remove-note-lock",
        writeInfo: true,
        replaceFilesWithKind: [LOCKED_NOTE_KIND, ...generatedCovers(row)],
        newFiles: text
          ? [
              {
                kind: "text_file",
                filename: NOTE_FILE,
                bytes: Buffer.from(text, "utf8"),
                mimeType: NOTE_MIME_TYPE,
              },
            ]
          : [],
      },
    );
    if (!updated || isLockedNote(updated)) {
      return { ok: false, error: "Couldn't remove this Note's lock." };
    }
    /** A version that fails to write stays sealed, and opens while the Library is unlocked. */
    await openVersions().catch((cause: unknown) => {
      log.warn("[pond note-lock] some versions stayed sealed", id, cause);
    });
    await redrawCover(id, "user:remove-note-lock");
    return { ok: true };
  });
}

/** Whether the Note's `info.json` still holds a description. */
async function infoHoldsText(id: string): Promise<boolean> {
  const bytes = await readLibraryMedia(saveFile(id, INFO_FILE)).catch(
    () => null,
  );
  if (!bytes) return false;
  try {
    const info = InfoText.safeParse(JSON.parse(bytes.toString("utf8")));
    return info.success && Boolean(info.data.description);
  } catch {
    return false;
  }
}

/** Whether the Note's enrichment sidecar still holds text made from it. */
async function sidecarHoldsText(id: string): Promise<boolean> {
  const stored = await readEnrichmentSidecar(id);
  return Boolean(
    stored?.caption ||
    stored?.ocrText ||
    stored?.transcript ||
    stored?.suggestedTags,
  );
}

/** Finishes a lock that stopped part way: a crash, or a plain file another app held open. */
async function sweepLockedNote(id: string): Promise<void> {
  const row = await loadRow(id);
  if (!row || !isLockedNote(row)) return;
  const dir = saveDir(id);
  for (const name of await readdir(dir).catch(() => [])) {
    if (isMarkdownPath(name)) {
      await rm(join(dir, name), { force: true }).catch((cause: unknown) => {
        log.warn("[pond note-lock] plain copy still left behind", id, cause);
      });
    }
  }
  const rowHoldsText = [
    row.description,
    row.embedding,
    row.embeddingInput,
    row.suggestedTags,
    row.caption,
    row.ocrText,
    row.transcript,
  ].some((value) => value !== null);
  if (
    rowHoldsText ||
    (await infoHoldsText(id)) ||
    (await sidecarHoldsText(id))
  ) {
    await persistSave(id, BODY_DERIVED, {
      actorReason: "system:lock-note-sweep",
      writeInfo: true,
    });
    await redrawCover(id, "system:lock-note-sweep");
  }
  await removeLibraryTextVector(row);
  await forgetDerivedText(id);
}

/**
 * Looks over every locked Note once, at startup, and removes text a lock
 * that stopped part way left behind: a plain `note.md`, a description in the
 * row or `info.json`, text made from the Note in its enrichment sidecar, its
 * vector, and the change log's copies.
 */
export async function sweepLockedNotes(): Promise<void> {
  const db = await getDb();
  const rows = db
    .select({ id: saves.id })
    .from(saves)
    .where(lockedNoteWhere())
    .all();
  for (const { id } of rows) {
    await serialized(id, () => sweepLockedNote(id)).catch((cause: unknown) => {
      log.warn("[pond note-lock] couldn't sweep a locked Note", id, cause);
    });
  }
}
