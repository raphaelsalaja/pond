import log from "electron-log/renderer";
import { z } from "zod";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import { openSave } from "@/features/saves/lib/save-nav";
import { selectOnlySave } from "@/features/saves/lib/select";

const CreatedSchema = z.object({
  ok: z.boolean(),
  id: z.string().optional(),
});

/**
 * Makes a Note Save, the way New Note does. With Markdown, the text goes into
 * the Save first and then into its `note.md`, so a failed file write still
 * leaves the text in the Library.
 */
export async function createNoteSave(markdown = ""): Promise<string> {
  const body = markdown.trim() ? markdown : null;
  const result = CreatedSchema.parse(
    await window.pond.query("saves.createManual", {
      title: null,
      note: body,
      mediaType: "text",
    }),
  );
  if (!result.ok || !result.id) {
    throw new Error("Couldn't save the note. Try again.");
  }
  if (body) {
    await window.pond.query("saves.writeNote", {
      id: result.id,
      markdown: body,
    });
  }
  return result.id;
}

/** Puts a Note made for the user where New Note does: into the open folder, selected. */
export async function placeNewNote(id: string): Promise<void> {
  const nav = saveLibraryBridge.getNav();
  if (nav?.kind === "folder") {
    await window.pond
      .query("folders.addSaves", { folderId: nav.id, saveIds: [id] })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't file the new Note", cause);
      });
  }
  selectOnlySave(id);
}

/** Places a new Note the way New Note does, then opens it. */
export async function showNewNote(id: string): Promise<void> {
  await placeNewNote(id);
  openSave(id);
}
