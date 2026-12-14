import log from "electron-log/renderer";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  noteBodyForSave,
  noteFileIndex,
  noteRevisionIndex,
} from "@/features/saves/lib/text";
import type { Save } from "@/features/saves/types";
import { NoteWriter } from "./note-writer";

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
): [NoteContent, (next: Omit<NoteContent, "revision">) => void, NoteWriter] {
  const [content, setContent] = useState<NoteContent>(() => ({
    markdown: noteBodyForSave(save),
    frontmatter: "",
    revision: 0,
  }));
  const initialMarkdown = useRef(content.markdown);
  const contentRef = useRef(content);
  useLayoutEffect(() => {
    contentRef.current = content;
  }, [content]);
  const replaceRef = useRef<(next: Omit<NoteContent, "revision">) => void>(
    () => undefined,
  );
  const [writer] = useState(
    () =>
      new NoteWriter({
        id: save.id,
        base: {
          revision: save.files[noteRevisionIndex(save)]?.sha256 ?? null,
          markdown: content.markdown,
        },
        query: {
          readNote: (input) => window.pond.query("saves.readNote", input),
          writeNote: (input) => window.pond.query("saves.writeNote", input),
        },
        shown: () => contentRef.current,
        onReplace: (next) =>
          replaceRef.current({
            markdown: next.markdown,
            frontmatter: next.frontmatter ?? contentRef.current.frontmatter,
          }),
      }),
  );
  const reads = readsNoteFile(save);

  const replace = useCallback(
    (next: Omit<NoteContent, "revision">) => {
      writer.replaced(next.markdown);
      setContent((current) => ({ ...next, revision: current.revision + 1 }));
    },
    [writer],
  );
  useLayoutEffect(() => {
    replaceRef.current = replace;
  }, [replace]);

  useEffect(() => {
    if (!reads) return;
    let cancelled = false;
    void window.pond
      .query("saves.readNote", { id: save.id })
      .then((result) => {
        if (cancelled || !result.ok) return;
        if (touched()) {
          writer.seed({
            revision: result.revision,
            markdown: initialMarkdown.current,
          });
          return;
        }
        const current = contentRef.current;
        if (
          current.markdown.trim() === result.markdown.trim() &&
          current.frontmatter === result.frontmatter
        ) {
          writer.seed({
            revision: result.revision,
            markdown: current.markdown,
          });
          return;
        }
        writer.seed({
          revision: result.revision,
          markdown: result.markdown,
        });
        writer.replaced(result.markdown);
        setContent((currentContent) => ({
          markdown: result.markdown,
          frontmatter: result.frontmatter,
          revision: currentContent.revision + 1,
        }));
      })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't read the note file", cause);
      });
    return () => {
      cancelled = true;
    };
    /** Reads once per Note; later changes arrive through the writer. */
  }, [reads, save.id, touched, writer]);

  return [content, replace, writer];
}
