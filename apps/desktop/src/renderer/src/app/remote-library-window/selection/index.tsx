import { Button, Chip, Input, Rating } from "@pond/ui";
import type {
  RemoteBulkEditInput,
  RemoteFolder,
  RemoteLibraryApi,
} from "@shared/remote-library-contracts";
import { useState } from "react";
import type { FormEvent } from "react";
import styles from "./styles.module.css";

interface SelectionProps {
  api: RemoteLibraryApi;
  /** The selected Saves, two or more. */
  ids: ReadonlyArray<string>;
  /** Every folder in the server's Library. */
  folders: ReadonlyArray<RemoteFolder>;
  /** Splits what was typed into tags. */
  tagsIn: (draft: string) => Array<string>;
  /** Called after the server applied an edit, to read the sidebar and Saves again. */
  onChanged: () => void | Promise<void>;
  /** Called after the server moved the Saves to Trash. */
  onTrashed: (ids: ReadonlyArray<string>) => void;
  onClear: () => void;
}

/** Tags, rates, favorites, files and trashes every selected Save on the server in one edit. */
export function Selection({
  api,
  ids,
  folders,
  tagsIn,
  onChanged,
  onTrashed,
  onClear,
}: SelectionProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const edit = async (input: RemoteBulkEditInput) => {
    if (pending) return false;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.editMany(input);
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      if (input.kind === "trash") {
        onTrashed(input.ids);
        return true;
      }
      setNotice(
        result.changed === 1
          ? "Changed 1 Save."
          : `Changed ${result.changed} Saves.`,
      );
      await onChanged();
      return true;
    } catch {
      setError("Pond couldn't send that change. Try again.");
      return false;
    } finally {
      setPending(false);
    }
  };

  const all = [...ids];
  const submitTags = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const add = tagsIn(draft);
    if (add.length === 0) return;
    if (await edit({ kind: "tags", ids: all, add, remove: [] })) setDraft("");
  };

  return (
    <aside className={styles.root} aria-label="Selected Saves">
      <div className={styles.head}>
        <h2 className={styles.title}>{ids.length} Saves Selected</h2>
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      <section className={styles.section}>
        <h3 className={styles.label}>Tags</h3>
        <form
          className={styles.add}
          onSubmit={(event) => void submitTags(event)}
          noValidate
        >
          <Input.Root size="sm">
            <Input.Field
              aria-label="Add Tag to Selected"
              placeholder="Add a tag to all"
              autoCapitalize="none"
              value={draft}
              onValueChange={setDraft}
              disabled={pending}
            />
          </Input.Root>
        </form>
      </section>
      <div className={styles.row}>
        <Rating
          size="sm"
          value={0}
          onValueChange={(rating) =>
            void edit({ kind: "rating", ids: all, rating })
          }
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() =>
            void edit({ kind: "favorite", ids: all, favorite: true })
          }
        >
          Favorite
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() =>
            void edit({ kind: "favorite", ids: all, favorite: false })
          }
        >
          Unfavorite
        </Button>
      </div>
      {folders.length > 0 ? (
        <section className={styles.section}>
          <h3 className={styles.label}>Add to Folder</h3>
          <Chip.Root className={styles.chips}>
            {folders.map((folder) => (
              <Chip.Action
                key={folder.id}
                tone="suggested"
                disabled={pending}
                onClick={() =>
                  void edit({
                    kind: "folders",
                    ids: all,
                    add: [folder.id],
                    remove: [],
                  })
                }
              >
                {folder.name}
              </Chip.Action>
            ))}
          </Chip.Root>
        </section>
      ) : null}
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
        onClick={() => void edit({ kind: "trash", ids: all })}
      >
        Move to Trash
      </Button>
    </aside>
  );
}
