import { Button, Chip, Input, Rating, Toggle } from "@pond/ui";
import type {
  RemoteEditInput,
  RemoteFolder,
  RemoteLibraryApi,
  RemoteSave,
} from "@shared/remote-library-contracts";
import { useEffect, useState } from "react";
import styles from "./styles.module.css";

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
    const result = await api.edit(input);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (input.kind === "trash") onTrash(result.save);
    else onChange(result.save);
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
