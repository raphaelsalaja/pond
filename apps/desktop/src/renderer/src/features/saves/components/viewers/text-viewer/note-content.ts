import log from "electron-log/renderer";
import { useEffect, useState } from "react";
import { noteBodyForSave, noteFileIndex } from "@/features/saves/lib/text";
import type { Save } from "@/features/saves/types";

export interface NoteContent {
  markdown: string;
  frontmatter: string;
  /** Changes when the text came from outside the editor, so the editor starts over from it. */
  revision: number;
}

/** A Note Pond keeps on disk: a local text Save, or one with a Markdown Asset. */
export function readsNoteFile(save: Save): boolean {
  if (save.source !== "local") return false;
  return noteFileIndex(save) >= 0 || save.mediaType?.toLowerCase() === "text";
}

/**
 * The Note's Markdown, starting from the description Pond keeps for search,
 * then from its file once that has been read. `touched` reports whether the
 * reader already typed, so a late read never replaces their words.
 */
export function useNoteContent(
  save: Save,
  touched: () => boolean,
): [NoteContent, (next: Omit<NoteContent, "revision">) => void] {
  const [content, setContent] = useState<NoteContent>(() => ({
    markdown: noteBodyForSave(save),
    frontmatter: "",
    revision: 0,
  }));
  const reads = readsNoteFile(save);

  useEffect(() => {
    if (!reads) return;
    let cancelled = false;
    void window.pond
      .query("saves.readNote", { id: save.id })
      .then((result) => {
        if (cancelled || !result.ok || touched()) return;
        setContent((current) =>
          current.markdown.trim() === result.markdown.trim() &&
          current.frontmatter === result.frontmatter
            ? current
            : {
                markdown: result.markdown,
                frontmatter: result.frontmatter,
                revision: current.revision + 1,
              },
        );
      })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't read the note file", cause);
      });
    return () => {
      cancelled = true;
    };
    /** Reads once per Note; later edits come from the editor itself. */
  }, [reads, save.id, touched]);

  const replace = (next: Omit<NoteContent, "revision">) =>
    setContent((current) => ({ ...next, revision: current.revision + 1 }));

  return [content, replace];
}
