import { EditorStateExtension } from "@lexical/extension";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalExtensionComposer } from "@lexical/react/LexicalExtensionComposer";
import { useExtensionDependency } from "@lexical/react/useExtensionComponent";
import { useSignalValue } from "@lexical/react/useExtensionSignalValue";
import { Input } from "@pond/ui";
import { isElement } from "@pond/ui/dom";
import { isLockedNote } from "@shared/locked-note";
import { joinNoteDocument, splitNoteDocument } from "@shared/note-document";
import { Debouncer } from "@tanstack/pacer";
import log from "electron-log/renderer";
import { getNearestEditorFromDOMNode } from "lexical";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";
import { ViewerHud } from "@/features/saves/components/viewers/hud";
import {
  ChromePortal,
  ViewerChrome,
} from "@/features/saves/components/viewers/media-viewer/chrome";
import { ViewerSaveNav } from "@/features/saves/components/viewers/viewer-save-nav";
import { ensureTextCover } from "@/features/saves/lib/ensure-text-cover";
import { mutateSave } from "@/features/saves/lib/mutate";
import { closeSave, openSaveId } from "@/features/saves/lib/save-nav";
import {
  displayTitleForSave,
  noteFileIndex,
  noteRevisionIndex,
} from "@/features/saves/lib/text";
import { noteDock, useDockedNoteId } from "@/features/saves/state/note-dock";
import { useNoteLockStatus } from "@/features/saves/state/note-lock";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { stopAppHotkeysFromEditable } from "@/shared/lib/editable-target";
import { formatAbsolute } from "@/shared/lib/format";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import { BlockSelectionPlugin } from "./block-selection";
import { CollapsiblePlugin } from "./collapsible";
import { DraggableBlockPlugin } from "./draggable-block";
import { FormatToolbar } from "./format-toolbar";
import { LockedNote } from "./locked-note";
import { markdownFromEditor } from "./markdown";
import { MentionMenu } from "./mention-menu";
import { MermaidPreview } from "./mermaid-preview";
import { readsNoteFile, useNoteContent } from "./note-content";
import { createNoteExtension } from "./note-extension";
import { NoteFilesPlugin } from "./note-files-plugin";
import { NoteFolderContext } from "./note-folder";
import type { NoteWriter } from "./note-writer";
import { NoteOutline } from "./outline";
import { PreviewChecklistPlugin } from "./preview-checklist";
import { SaveDropPlugin } from "./save-drop";
import { NoteShortcuts } from "./shortcuts";
import { SlashMenu } from "./slash-menu";
import { TableControls } from "./table-controls";
import { NoteFind, NoteMenu } from "./toolbar";
import { YouTubeEmbed } from "./youtube-embed";
import styles from "./styles.module.css";

export const NOTE_TITLE_PLACEHOLDER = "Untitled";
export const NOTE_BODY_PLACEHOLDER = "Write anything, or type / for commands";

/**
 * The Note's one editing session. `docked` hosts it in the pane beside the
 * Library, where it keeps its own bar instead of lifting it into the window
 * toolbar.
 */
export function TextViewer({
  save,
  docked = false,
}: {
  save: Save;
  docked?: boolean;
}) {
  const sealed = useSealed(save);
  return (
    <ViewerChrome lift={!docked}>
      {sealed === "closed" ? (
        <LockedNoteSession save={save} docked={docked} />
      ) : (
        <TextViewerSession
          key={`${save.id}:${save.source === "local" ? "edit" : "read"}:${sealed}`}
          save={save}
          docked={docked}
        />
      )}
    </ViewerChrome>
  );
}

/**
 * Whether a Note is locked and, if so, whether its Library's locked Notes are
 * open. Until the main process answers, a locked Note counts as closed.
 */
function useSealed(save: Save): "plain" | "open" | "closed" {
  const status = useNoteLockStatus();
  if (!isLockedNote(save)) return "plain";
  return status?.unlocked ? "open" : "closed";
}

/** A locked Note while it's closed: its bar, and a field for the Lock Password in place of the text. */
function LockedNoteSession({ save, docked }: { save: Save; docked: boolean }) {
  return (
    <div className={styles.root} data-docked={docked || undefined}>
      <ChromePortal slot="top">
        <ViewerHud.Bar
          label="Text"
          start={docked ? null : <ViewerSaveNav saveId={save.id} />}
        />
      </ChromePortal>
      <LockedNote save={save} />
    </div>
  );
}

/** Docks the Note beside the Library, moving it out of the viewer so only the pane edits it, and keeps the writer in it. */
function setDocked(id: string, docked: boolean): void {
  if (!docked) {
    noteDock.undock(id);
    return;
  }
  noteDock.dock(id);
  if (openSaveId() === id) closeSave();
  noteDock.focus();
}

/** Puts the caret back in the Note's text, or on its pane when it has no text to edit. */
function focusNote(root: HTMLElement | null): void {
  const body = root?.querySelector<HTMLElement>('[contenteditable="true"]');
  const editor = body ? getNearestEditorFromDOMNode(body) : null;
  if (editor) {
    editor.focus();
    return;
  }
  const field = root?.querySelector<HTMLElement>("textarea, input");
  if (field) {
    field.focus();
    return;
  }
  root?.closest<HTMLElement>("[data-note-dock]")?.focus();
}

/**
 * A Note as Quick Preview shows it: formatted and read from its file. The
 * text stays read-only, but a local Note that isn't locked can tick its
 * checklist items, and the change is written back to its file.
 */
export function NotePreview({ save }: { save: Save }) {
  if (useSealed(save) === "closed") {
    return (
      <div className={styles.root} data-preview="">
        <LockedNote save={save} autoFocus={false} />
      </div>
    );
  }
  return <OpenNotePreview save={save} />;
}

function OpenNotePreview({ save }: { save: Save }) {
  const touchedRef = useRef(false);
  const touched = useCallback(() => touchedRef.current, []);
  const markTouched = useCallback(() => {
    touchedRef.current = true;
  }, []);
  const [content, , writer] = useNoteContent(save, touched);
  const [viewer] = usePrefs("viewer");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [locked] = useLocked(save.id);
  /** The docked Note is written only by its pane, so its preview leaves the checklist alone. */
  const docked = useDockedNoteId() === save.id;
  const tickable = save.source === "local" && !locked && !docked;
  return (
    <div
      className={styles.root}
      data-preview=""
      data-tickable={tickable ? "" : undefined}
      data-scroll-fade="vertical"
      data-typeface={viewer.noteTypeface}
      data-text-size={viewer.noteTextSize}
      data-width={viewer.noteWidth}
    >
      <NoteEditor
        key={`${save.id}:${content.revision}`}
        save={save}
        markdown={content.markdown}
        editable={tickable}
        writable={false}
        autoFocus={false}
        setDocument={noDocument}
        bodyRef={bodyRef}
        onChange={noChange}
        onTick={tickable ? markTouched : null}
        writer={writer}
      />
    </div>
  );
}

function noDocument(): void {}
function noChange(): void {}

const LOCKED_KEY = "pond.note.locked";

function lockedNotes(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCKED_KEY) ?? "[]");
    return new Set(
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Locking a Note is remembered per Note, so a reference spec stays read-only. */
function useLocked(id: string): [boolean, (locked: boolean) => void] {
  const [locked, setLocked] = useState(() => lockedNotes().has(id));
  const update = (next: boolean) => {
    const ids = lockedNotes();
    if (next) ids.add(id);
    else ids.delete(id);
    localStorage.setItem(LOCKED_KEY, JSON.stringify([...ids]));
    setLocked(next);
  };
  return [locked, update];
}

function TextViewerSession({ save, docked }: { save: Save; docked: boolean }) {
  const editable = save.source === "local";
  const touchedRef = useRef(false);
  const touched = useCallback(() => touchedRef.current, []);
  const [content, replaceContent, writer] = useNoteContent(save, touched);
  const [body, setBody] = useState(content.markdown);
  const [syncedRevision, setSyncedRevision] = useState(content.revision);
  if (syncedRevision !== content.revision) {
    setSyncedRevision(content.revision);
    setBody(content.markdown);
  }
  const [locked, setLocked] = useLocked(save.id);
  const [source, setSource] = useState(false);
  const [outline, setOutline] = useState(false);
  const [finding, setFinding] = useState(false);
  const [viewer] = usePrefs("viewer");
  const documentRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const writable = editable && !locked;
  const empty = !save.title?.trim() && !content.markdown;
  const fileIndex = noteFileIndex(save);
  const title = displayTitleForSave(save);
  const fileText = joinNoteDocument(
    {
      frontmatter: content.frontmatter,
      heading: false,
      body,
    },
    null,
  );

  useEffect(() => {
    ensureTextCover(save);
  }, [save]);

  useEffect(() => {
    if (source) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f") return;
      /** With a Note docked beside another open Save, Find goes to the side that has focus. */
      const inDock =
        isElement(event.target) &&
        event.target.closest("[data-note-dock]") !== null;
      if (inDock !== docked) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setFinding(true);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [docked, source]);

  /** The pane's editor is where focus goes when the Library hands it back. */
  useLayoutEffect(() => {
    if (!docked) return;
    return noteDock.onFocus(save.id, () => focusNote(scrollerRef.current));
  }, [docked, save.id]);

  const setDocument = useCallback((node: HTMLDivElement | null) => {
    documentRef.current = node;
  }, []);

  const leaveSource = (text: string) => {
    const next = splitNoteDocument(text, null);
    replaceContent({ markdown: next.body, frontmatter: next.frontmatter });
    setSource(false);
  };

  return (
    <div
      className={styles.root}
      ref={scrollerRef}
      data-scroll-fade="vertical"
      data-docked={docked || undefined}
      data-typeface={viewer.noteTypeface}
      data-text-size={viewer.noteTextSize}
      data-width={viewer.noteWidth}
    >
      <ChromePortal slot="top">
        <ViewerHud.Bar
          label="Text"
          start={docked ? null : <ViewerSaveNav saveId={save.id} />}
          center={
            finding && !source ? (
              <NoteFind
                documentRef={documentRef}
                markdown={fileText}
                onClose={() => setFinding(false)}
              />
            ) : null
          }
          end={
            <NoteMenu
              save={save}
              title={title}
              markdown={fileText}
              fileIndex={fileIndex}
              editable={editable}
              locked={locked}
              onLockedChange={setLocked}
              docked={docked}
              onDockedChange={(next) => setDocked(save.id, next)}
              source={source}
              onSourceChange={(next) => {
                if (next) {
                  setFinding(false);
                  setSource(true);
                } else {
                  leaveSource(fileText);
                }
              }}
              outline={outline}
              onOutlineChange={setOutline}
              onFind={() => setFinding(true)}
              documentRef={documentRef}
              onRestored={(markdown, frontmatter) =>
                replaceContent({ markdown, frontmatter })
              }
            />
          }
        />
      </ChromePortal>
      {outline && !source ? (
        <NoteOutline
          bodyRef={bodyRef}
          scrollerRef={scrollerRef}
          revision={`${content.revision}:${body}`}
        />
      ) : null}
      {source ? (
        <SourceEditor
          save={save}
          initial={fileText}
          writable={writable}
          onChange={(text) => {
            touchedRef.current = true;
            const next = splitNoteDocument(text, null);
            setBody(next.body);
          }}
        />
      ) : (
        <NoteEditor
          key={`${save.id}:${content.revision}`}
          save={save}
          markdown={content.markdown}
          editable={editable}
          writable={writable}
          autoFocus={empty && writable}
          setDocument={setDocument}
          bodyRef={bodyRef}
          onChange={(markdown) => {
            touchedRef.current = true;
            setBody(markdown);
          }}
          writer={writer}
        />
      )}
    </div>
  );
}

function NoteEditor({
  save,
  markdown,
  editable,
  writable,
  autoFocus,
  setDocument,
  bodyRef,
  onChange,
  onTick = null,
  writer,
}: {
  save: Save;
  markdown: string;
  editable: boolean;
  writable: boolean;
  autoFocus: boolean;
  setDocument: (node: HTMLDivElement | null) => void;
  bodyRef: RefObject<HTMLDivElement | null>;
  onChange: (markdown: string) => void;
  /** Lets a read-only Note tick its checklist items. */
  onTick?: (() => void) | null;
  writer: NoteWriter;
}) {
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      setAnchor(node);
      setDocument(node);
    },
    [setDocument],
  );
  const [extension] = useState(() =>
    createNoteExtension({ markdown, editable: writable }),
  );
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const flush = useCallback(
    () => flushRef.current?.() ?? Promise.resolve(false),
    [],
  );
  const { id, files } = save;
  const folder = useMemo(() => ({ id, files }), [id, files]);
  return (
    <NoteFolderContext value={folder}>
      <LexicalExtensionComposer extension={extension} contentEditable={null}>
        <div className={styles.document} ref={attach}>
          {writable ? (
            <TitleField
              saveId={save.id}
              title={save.title ?? ""}
              autoFocus={autoFocus}
            />
          ) : (
            <h1 className={styles.title}>{displayTitleForSave(save)}</h1>
          )}
          <NoteMeta save={save} />
          <div className={styles.body} ref={bodyRef}>
            {writable ? (
              <ContentEditable
                className={styles.editor}
                aria-label="Note"
                aria-placeholder={NOTE_BODY_PLACEHOLDER}
                placeholder={
                  <div className={styles.placeholder}>
                    {NOTE_BODY_PLACEHOLDER}
                  </div>
                }
                onKeyDown={stopAppHotkeysFromEditable}
              />
            ) : (
              <ContentEditable
                className={styles.editor}
                aria-label="Note"
                onKeyDown={stopAppHotkeysFromEditable}
              />
            )}
          </div>
        </div>
        <EditableSync writable={writable} />
        <CollapsiblePlugin />
        <MermaidPreview />
        {writable ? (
          <>
            <NoteShortcuts />
            <SlashMenu />
            <FormatToolbar />
            <YouTubeEmbed />
            <TableControls />
            <MentionMenu saveId={save.id} />
            <SaveDropPlugin saveId={save.id} />
            {anchor ? (
              <>
                <BlockSelectionPlugin anchor={anchor} />
                <DraggableBlockPlugin
                  anchor={anchor}
                  extract={editable ? { saveId: save.id, flush } : null}
                />
              </>
            ) : null}
            {readsNoteFile(save) ? <NoteFilesPlugin saveId={save.id} /> : null}
          </>
        ) : null}
        {!writable && onTick ? (
          <PreviewChecklistPlugin onToggle={onTick} />
        ) : null}
        {editable ? (
          <PersistPlugin
            save={save}
            onChange={onChange}
            flushRef={flushRef}
            writer={writer}
          />
        ) : null}
      </LexicalExtensionComposer>
    </NoteFolderContext>
  );
}

function EditableSync({ writable }: { writable: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    editor.setEditable(writable);
  }, [editor, writable]);
  return null;
}

function SourceEditor({
  save,
  initial,
  writable,
  onChange,
}: {
  save: Save;
  initial: string;
  writable: boolean;
  onChange: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const persist = useMemo(
    () =>
      new Debouncer(
        (id: string, next: string) => {
          void writeNoteSource(id, next);
        },
        { wait: 400 },
      ),
    [],
  );
  useEffect(() => () => persist.flush(), [persist]);
  return (
    <div className={styles.document}>
      <h1 className={styles.title}>{displayTitleForSave(save)}</h1>
      <NoteMeta save={save} />
      <Input.Textarea
        appearance="bare"
        sizing="content"
        className={styles.source}
        value={text}
        readOnly={!writable}
        spellCheck={false}
        aria-label="Markdown"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          onChange(next);
          persist.maybeExecute(save.id, next);
        }}
        onKeyDown={stopAppHotkeysFromEditable}
      />
    </div>
  );
}

async function writeNoteSource(id: string, source: string): Promise<void> {
  const body = splitNoteDocument(source, null).body.trim() || null;
  const prev = pool.get(id);
  if (prev) pool.upsert({ ...prev, description: body });
  const result = await window.pond
    .query("saves.writeNote", { id, source })
    .catch((cause: unknown) => {
      log.warn("[pond note] couldn't write the note", cause);
      return null;
    });
  if (!result?.ok) {
    notify({
      id: "note-write",
      title: "Couldn't save this Note",
      description: "Your text is still here. Pond will try again as you type.",
    });
  }
}

/** Linear's quiet line under the title: when the Note was made. */
function NoteMeta({ save }: { save: Save }) {
  const created = new Date(save.savedAt);
  return (
    <p className={styles.meta}>
      Created{" "}
      <time
        dateTime={created.toISOString()}
        title={formatAbsolute(save.savedAt)}
      >
        {relativeTimeFromMs(save.savedAt)}
      </time>
    </p>
  );
}

function TitleField({
  saveId,
  title,
  autoFocus,
}: {
  saveId: string;
  title: string;
  autoFocus: boolean;
}) {
  const [editor] = useLexicalComposerContext();
  const [draft, setDraft] = useState(title);
  const [syncedTitle, setSyncedTitle] = useState(title);
  if (title !== syncedTitle) {
    setSyncedTitle(title);
    if (title.trim() !== draft.trim()) setDraft(title);
  }
  const inputRef = useRef<HTMLInputElement>(null);
  const persist = useMemo(
    () =>
      new Debouncer(
        (id: string, next: string) => {
          const value = next.trim() || null;
          const current = pool.get(id)?.title?.trim() || null;
          if (value === current) return;
          void mutateSave(id, { title: value }, { actorReason: "user:rename" })
            .then(() =>
              window.pond.query("saves.retitleNote", {
                id,
                previous: current,
              }),
            )
            .catch((cause: unknown) => {
              log.warn("[pond note] couldn't move the heading", cause);
            });
        },
        { wait: 400 },
      ),
    [],
  );

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => () => persist.flush(), [persist]);

  return (
    <Input.Field
      ref={inputRef}
      appearance="bare"
      className={styles.title}
      value={draft}
      placeholder={NOTE_TITLE_PLACEHOLDER}
      aria-label="Title"
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        persist.maybeExecute(saveId, next);
      }}
      onBlur={() => persist.flush()}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          editor.focus();
        }
        stopAppHotkeysFromEditable(event);
      }}
    />
  );
}

/** Writes the Note's file as it is edited, and mirrors its text into the Save for search and cards. Says whether the text was kept. */
async function writeNoteBody(
  save: Save,
  markdown: string,
  writer: NoteWriter,
  live: () => string,
): Promise<boolean> {
  const description = markdown.trim() || null;
  const prev = pool.get(save.id) ?? save;
  pool.upsert({ ...prev, description });
  if (!readsNoteFile(save)) {
    return mutateSave(
      save.id,
      { description },
      { actorReason: "user:edit-description", throwOnError: true },
    ).then(
      () => true,
      (cause: unknown) => {
        log.warn("[pond note] couldn't save the note's text", cause);
        return false;
      },
    );
  }
  const written = await writer.write(markdown, live);
  if (!written) {
    notify({
      id: "note-write",
      title: "Couldn't save this Note",
      description: "Your text is still here. Pond will try again as you type.",
    });
    return false;
  }
  return true;
}

function PersistPlugin({
  save,
  onChange,
  flushRef,
  writer,
}: {
  save: Save;
  onChange: (markdown: string) => void;
  /** Writes the live text now, for an edit that must know it reached the file. */
  flushRef: RefObject<(() => Promise<boolean>) | null>;
  writer: NoteWriter;
}) {
  const [editor] = useLexicalComposerContext();
  const live = useCallback(() => markdownFromEditor(editor), [editor]);
  const saveRef = useRef(save);
  const onChangeRef = useRef(onChange);
  const writerRef = useRef(writer);
  useLayoutEffect(() => {
    saveRef.current = save;
    onChangeRef.current = onChange;
    writerRef.current = writer;
  }, [onChange, save, writer]);
  const last = useRef<string | null>(null);
  const { output } = useExtensionDependency(EditorStateExtension);
  const editorState = useSignalValue(output);
  const persistRef = useRef<Debouncer<(markdown: string) => void> | null>(null);

  useEffect(() => {
    const commit = async (markdown: string): Promise<boolean> => {
      const current = saveRef.current;
      const next = markdown.trim() || null;
      const prev = pool.get(current.id)?.description?.trim() || null;
      if (next === prev && !readsNoteFile(current)) return true;
      writerRef.current.setPending(false);
      const written = await writeNoteBody(
        current,
        markdown,
        writerRef.current,
        live,
      );
      const latest = pool.get(current.id) ?? current;
      ensureTextCover({ ...latest, description: next }, { force: true });
      return written;
    };
    const persist = new Debouncer(
      (markdown: string) => {
        void commit(markdown);
      },
      { wait: 400 },
    );
    persistRef.current = persist;
    flushRef.current = () => {
      persist.cancel();
      const markdown = markdownFromEditor(editor);
      if (markdown !== last.current) {
        last.current = markdown;
        onChangeRef.current(markdown);
      }
      return commit(markdown);
    };
    return () => {
      persist.flush();
      persistRef.current = null;
      flushRef.current = null;
    };
  }, [editor, flushRef, live]);

  useEffect(() => {
    if (!editorState) {
      return;
    }
    const markdown = markdownFromEditor(editor);
    if (last.current === null) {
      last.current = markdown;
      writerRef.current.mount(live, markdown);
      return;
    }
    if (markdown === last.current) return;
    last.current = markdown;
    onChangeRef.current(markdown);
    persistRef.current?.maybeExecute(markdown);
    if (readsNoteFile(saveRef.current)) writerRef.current.setPending(true);
  }, [editor, editorState, live]);

  const fileSha = readsNoteFile(save)
    ? (save.files[noteRevisionIndex(save)]?.sha256 ?? null)
    : null;
  useEffect(() => {
    if (readsNoteFile(save)) writer.check(fileSha);
  }, [fileSha, save, writer]);

  return null;
}
