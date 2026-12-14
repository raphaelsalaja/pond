import { expect, it } from "vitest";
import { isLockedNote, lockedNoteFileIndex } from "./locked-note";
import { isNoteSaveRow } from "./note-saves";

const locked = {
  source: "local",
  mediaType: "text",
  files: [
    { kind: "thumbnail", path: "thumbnail.png" },
    { kind: "locked_note", path: "note.locked.json" },
  ],
};

it("tells a locked Note by its sealed file and keeps it in Notes", () => {
  expect(isLockedNote(locked)).toBe(true);
  expect(lockedNoteFileIndex(locked)).toBe(1);
  expect(isNoteSaveRow(locked)).toBe(true);
  expect(
    isLockedNote({ files: [{ kind: "text_file", path: "note.md" }] }),
  ).toBe(false);
});
