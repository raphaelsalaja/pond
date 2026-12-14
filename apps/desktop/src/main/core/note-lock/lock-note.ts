import { rm } from "node:fs/promises";
import { join } from "node:path";
import { saves, syncActions } from "@pond/schema/db";
import type { Save, SaveFile } from "@pond/schema/db";
import { and, eq, sql } from "drizzle-orm";
import log from "electron-log/main.js";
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
import { saveFile, thumbnailCacheRoot } from "../../paths";
import { serialized } from "../note-file";
import { convertNoteVersions } from "../note-versions";
import { persistSave } from "../persist-save";
import { runRenderTextCover } from "../pipeline/workers/render-text-cover";
import { readLibraryMedia } from "../storage/library-media-storage";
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
};

/** Keys the change log may hold a Note's words under. */
const LOGGED_BODY_KEYS = [
  "$.description",
  "$.embedding",
  "$.embeddingInput",
  "$.suggestedTags",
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

/** Removes everything derived from the old text outside the Note's folder, and draws a cover from the title alone. */
async function forgetDerivedText(id: string): Promise<void> {
  const db = await getDb();
  syncVec(db.$raw, "text", id, null, null);
  await forgetLoggedText(id);
  await rm(join(thumbnailCacheRoot(), thumbnailSaveDirName(id)), {
    recursive: true,
    force: true,
  }).catch((cause: unknown) => {
    log.warn("[pond note-lock] couldn't clear cached thumbnails", id, cause);
  });
}

async function redrawCover(id: string): Promise<void> {
  await runRenderTextCover(id, { force: true }).catch((cause: unknown) => {
    log.warn("[pond note-lock] couldn't redraw the cover", id, cause);
  });
}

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
    await convertNoteVersions(id, true, (version) =>
      serializeSealedNote(sealNote(key, id, version, sealed)),
    );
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
    if (!updated || !isLockedNote(updated)) {
      return { ok: false, error: "Couldn't lock this Note." };
    }
    await forgetDerivedText(id);
    await redrawCover(id);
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
    try {
      const bytes = await readLibraryMedia(saveFile(id, file.path));
      text = openNote(key, id, parseSealedNote(bytes.toString("utf8")));
      await convertNoteVersions(id, false, (version) =>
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
    await redrawCover(id);
    return { ok: true };
  });
}
