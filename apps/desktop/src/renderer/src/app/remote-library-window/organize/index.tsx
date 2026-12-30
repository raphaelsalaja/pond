import { Button, Chip, Input, Rating, Toggle } from "@pond/ui";
import type {
  RemoteEditInput,
  RemoteFolder,
  RemoteLibraryApi,
  RemoteSave,
} from "@shared/remote-library-contracts";
import { REMOTE_FOLDER_NAME_MAX } from "@shared/remote-library-contracts";
import log from "electron-log/renderer";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import styles from "./styles.module.css";

const UNREAD_EDIT =
  "Saved on the server. Pond couldn't read it back, so this may be out of date.";

/** The Save as the edit leaves it, for when the server applied it but couldn't be read back. */
function applied(save: RemoteSave, edit: RemoteEditInput): RemoteSave {
  switch (edit.kind) {
    case "rating":
      return { ...save, rating: edit.rating || null };
    case "favorite":
      return { ...save, favorite: edit.favorite };
    case "note":
      return { ...save, note: edit.note };
    case "title":
      return { ...save, title: edit.title.trim() };
    case "folders": {
      const removed = new Set(edit.remove);
      const kept = save.folderIds.filter((id) => !removed.has(id));
      return {
        ...save,
        folderIds: [
          ...kept,
          ...(edit.add ?? []).filter((id) => !kept.includes(id)),
        ],
      };
    }
    case "trash":
    case "restore":
      return save;
  }
}

interface OrganizeProps {
  api: RemoteLibraryApi;
  save: RemoteSave;
  onChange: (save: RemoteSave) => void;
  onTrash: (save: RemoteSave) => void;
  /** Every folder in the server's Library. */
  folders: ReadonlyArray<RemoteFolder>;
  onFolderCreated: (folder: RemoteFolder) => void;
}

/** Rates, favorites, files, annotates and trashes one Save on the server. */
export function Organize({
  api,
  save,
  folders,
  onFolderCreated,
  onChange,
  onTrash,
}: OrganizeProps) {
  /** Edits sent or waiting to be sent. */
  const [waiting, setWaiting] = useState(0);
  const pending = waiting > 0;
  const queue = useRef(Promise.resolve());
  /** The Save as the last finished edit left it, which a waiting edit builds on. */
  const latest = useRef(save);
  const trashed = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [note, setNote] = useState(save.note ?? "");
  const [folderDraft, setFolderDraft] = useState("");
  const { id } = save;

  useEffect(() => {
    latest.current = save;
  }, [save]);

  /** A note changed elsewhere replaces the field's text, unless something unsent is typed in it. */
  const shownNote = useRef(save.note ?? "");
  useEffect(() => {
    const next = save.note ?? "";
    const previous = shownNote.current;
    shownNote.current = next;
    setNote((typed) => (typed === previous ? next : typed));
  }, [save.note]);

  /** One edit goes to the server at a time. A later one waits its turn, so none is dropped. */
  const send = async (input: RemoteEditInput) => {
    if (trashed.current) return;
    setError(null);
    setNotice(null);
    try {
      const result = await api.edit(input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const next = result.save ?? applied(latest.current, input);
      latest.current = next;
      if (input.kind === "trash") {
        trashed.current = true;
        onTrash(next);
      } else {
        onChange(next);
      }
      if (!result.save) setNotice(UNREAD_EDIT);
    } catch {
      setError("Pond couldn't send that change. Try again.");
    }
  };

  const enqueue = (task: () => Promise<void>) => {
    setWaiting((count) => count + 1);
    queue.current = queue.current
      .then(task)
      .finally(() => setWaiting((count) => count - 1));
  };

  const edit = (input: RemoteEditInput) => enqueue(() => send(input));

  /** Creates the folder on the server, then files this Save in it. */
  const createFolder = async (name: string) => {
    setError(null);
    setNotice(null);
    try {
      const result = await api.createFolder(name);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onFolderCreated(result.folder);
      setFolderDraft("");
      await send({ kind: "folders", id, add: [result.folder.id], remove: [] });
    } catch {
      setError("Pond couldn't send that change. Try again.");
    }
  };

  const submitFolder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = folderDraft.trim();
    if (!name) return;
    const match = name.toLowerCase();
    const existing = folders.find(
      (folder) =>
        folder.parentId === null && folder.name.toLowerCase() === match,
    );
    if (!existing) {
      enqueue(() => createFolder(name));
      return;
    }
    setFolderDraft("");
    if (!latest.current.folderIds.includes(existing.id)) {
      edit({ kind: "folders", id, add: [existing.id], remove: [] });
    }
  };

  /** The note as typed and as last sent, for the moment the panel goes away with text unsent. */
  const typedNote = useRef(note);
  useEffect(() => {
    typedNote.current = note;
  }, [note]);
  const sentNote = useRef(save.note || null);

  const saveNote = () => {
    const next = note.trim() ? note : null;
    if (next !== (latest.current.note || null) && next !== sentNote.current) {
      sentNote.current = next;
      edit({ kind: "note", id, note: next });
    }
  };

  /**
   * The note is sent when the field loses focus. A Save that leaves the list takes the panel
   * with it and no focus is lost, so what was typed is sent as the panel goes.
   */
  useEffect(
    () => () => {
      if (trashed.current) return;
      const next = typedNote.current.trim() ? typedNote.current : null;
      if (next === (latest.current.note || null) || next === sentNote.current) {
        return;
      }
      void api
        .edit({ kind: "note", id, note: next })
        .catch((cause: unknown) =>
          log.warn("[pond remote-library] unsent note wasn't saved", cause),
        );
    },
    [api, id],
  );

  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <Rating
          size="sm"
          value={save.rating ?? 0}
          onValueChange={(rating) => edit({ kind: "rating", id, rating })}
        />
        <Toggle
          size="sm"
          variant="outline"
          pressed={save.favorite}
          disabled={pending}
          onPressedChange={(favorite) =>
            edit({ kind: "favorite", id, favorite })
          }
        >
          Favorite
        </Toggle>
      </div>
      <section className={styles.section}>
        <h3 className={styles.label}>Folders</h3>
        {folders.length > 0 ? (
          <Chip.Root className={styles.chips}>
            {folders.map((folder) => {
              const filed = save.folderIds.includes(folder.id);
              return (
                <Chip.Action
                  key={folder.id}
                  tone={filed ? "applied" : "suggested"}
                  aria-pressed={filed}
                  disabled={pending}
                  onClick={() =>
                    edit({
                      kind: "folders",
                      id,
                      add: filed ? [] : [folder.id],
                      remove: filed ? [folder.id] : [],
                    })
                  }
                >
                  {folder.name}
                </Chip.Action>
              );
            })}
          </Chip.Root>
        ) : null}
        <form className={styles.add} onSubmit={submitFolder} noValidate>
          <Input.Root size="sm">
            <Input.Field
              aria-label="New Folder"
              placeholder="Add to a new folder"
              maxLength={REMOTE_FOLDER_NAME_MAX}
              value={folderDraft}
              onValueChange={setFolderDraft}
              disabled={pending}
            />
          </Input.Root>
        </form>
      </section>
      <section className={styles.section}>
        <h3 className={styles.label}>Note</h3>
        <Input.Root size="sm">
          <Input.Textarea
            aria-label="Note"
            placeholder="Add a note"
            rows={3}
            value={note}
            onValueChange={setNote}
            onBlur={saveNote}
          />
        </Input.Root>
      </section>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        className={styles.trash}
        disabled={pending}
        onClick={() => edit({ kind: "trash", id })}
      >
        Move to Trash
      </Button>
    </div>
  );
}
