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
  /** Called after the server applied an edit, with what to say, to read the sidebar and Saves again. */
  onChanged: (message: string) => void | Promise<void>;
  /** Called when an edit was refused or couldn't be sent, with why. */
  onRefused: (message: string) => void;
  /** Called after the server moved Saves to Trash, with the ones this edit moved and whether others were in Trash already. */
  onTrashed: (ids: ReadonlyArray<string>, behind: boolean) => void;
  onClear: () => void;
}

/** Tags, rates, favorites, files and trashes every selected Save on the server in one edit. */
export function Selection({
  api,
  ids,
  folders,
  tagsIn,
  onChanged,
  onRefused,
  onTrashed,
  onClear,
}: SelectionProps) {
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState("");
  /** The rating last given to exactly these Saves. Until then their ratings may differ. */
  const key = ids.join("\n");
  const [rated, setRated] = useState<{ key: string; rating: number } | null>(
    null,
  );

  const edit = async (input: RemoteBulkEditInput) => {
    if (pending) return false;
    setPending(true);
    try {
      const result = await api.editMany(input);
      if (!result.ok) {
        onRefused(result.error);
        return false;
      }
      if (input.kind === "trash") {
        /** Saves another client already moved to Trash aren't this window's to bring back. */
        if (result.ids.length > 0) {
          onTrashed(result.ids, result.ids.length < input.ids.length);
        } else await onChanged("Those Saves were already in Trash.");
        return true;
      }
      if (input.kind === "rating") setRated({ key, rating: input.rating });
      await onChanged(
        result.changed === 1
          ? "Changed 1 Save."
          : `Changed ${result.changed} Saves.`,
      );
      return true;
    } catch {
      onRefused("Pond couldn't send that change. Try again.");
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
          value={rated?.key === key ? rated.rating : null}
          disabled={pending}
          onValueChange={(rating) =>
            void edit({ kind: "rating", ids: all, rating })
          }
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => void edit({ kind: "rating", ids: all, rating: 0 })}
        >
          Clear Rating
        </Button>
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
