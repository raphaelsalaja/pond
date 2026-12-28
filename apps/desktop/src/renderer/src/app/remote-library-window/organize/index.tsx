import { Button, Chip, Input, Rating, Toggle } from "@pond/ui";
import type {
  RemoteEditInput,
  RemoteFolder,
  RemoteLibraryApi,
  RemoteSave,
} from "@shared/remote-library-contracts";
import { useEffect, useState } from "react";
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
}

/** Rates, favorites, files, annotates and trashes one Save on the server. */
export function Organize({ api, save, onChange, onTrash }: OrganizeProps) {
  const [folders, setFolders] = useState<Array<RemoteFolder>>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [note, setNote] = useState(save.note ?? "");
  const { id } = save;

  useEffect(() => {
    let active = true;
    void api.folders().then((result) => {
      if (active && result.ok) setFolders(result.folders);
    });
    return () => {
      active = false;
    };
  }, [api]);

  const edit = async (input: RemoteEditInput) => {
    if (pending) return;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.edit(input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const next = result.save ?? applied(save, input);
      if (input.kind === "trash") onTrash(next);
      else onChange(next);
      if (!result.save) setNotice(UNREAD_EDIT);
    } catch {
      setError("Pond couldn't send that change. Try again.");
    } finally {
      setPending(false);
    }
  };

  const saveNote = () => {
    const next = note.trim() ? note : null;
    if (next !== (save.note || null))
      void edit({ kind: "note", id, note: next });
  };

  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <Rating
          size="sm"
          value={save.rating ?? 0}
          onValueChange={(rating) => void edit({ kind: "rating", id, rating })}
        />
        <Toggle
          size="sm"
          variant="outline"
          pressed={save.favorite}
          disabled={pending}
          onPressedChange={(favorite) =>
            void edit({ kind: "favorite", id, favorite })
          }
        >
          Favorite
        </Toggle>
      </div>
      {folders.length > 0 ? (
        <section className={styles.section}>
          <h3 className={styles.label}>Folders</h3>
          <Chip.Root>
            {folders.map((folder) => {
              const filed = save.folderIds.includes(folder.id);
              return (
                <Chip.Action
                  key={folder.id}
                  tone={filed ? "applied" : "suggested"}
                  aria-pressed={filed}
                  disabled={pending}
                  onClick={() =>
                    void edit({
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
        </section>
      ) : null}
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
        onClick={() => void edit({ kind: "trash", id })}
      >
        Move to Trash
      </Button>
    </div>
  );
}
