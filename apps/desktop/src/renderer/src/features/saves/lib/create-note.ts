import { z } from "zod";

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
