import { Button, Dialog, Input } from "@pond/ui";
import { DataTable } from "@pond/ui/data-table";
import { useMemo, useState } from "react";
import { tagOperations } from "@/features/tags/operations/tag-client";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatPlural } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";
import type { TagsRowData } from "./lib/types";
import styles from "./styles.module.css";

type Draft = {
  kind: "merge" | "group";
  value: string;
};

function confirmBulkDelete(names: Array<string>, onDone: () => void) {
  const count = names.length;
  Dialog.confirm({
    title: `Delete ${formatPlural(count, { one: "Tag", other: "Tags" })}`,
    description: "They will be removed from every save.",
    confirmLabel: "Delete",
    onConfirm: async () => {
      try {
        await tagOperations.deleteTags(names);
        onDone();
      } catch (error) {
        notify({
          id: "tag-bulk",
          title: "Couldn't Delete Tags",
          description: errorCopy(error, "Try again."),
        });
      }
    },
  });
}

export function TagsBulkActionBar({
  rows,
}: {
  rows: ReadonlyArray<TagsRowData>;
}) {
  const tagNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const row of rows) {
      if (row.kind === "tag") m.set(row.id, row.tag.name);
      else
        for (const child of row.children)
          if (child.kind === "tag") m.set(child.id, child.tag.name);
    }
    return m;
  }, [rows]);

  const [draft, setDraft] = useState<Draft | null>(null);

  async function submitDraft(names: Array<string>, clear: () => void) {
    if (!draft || !names.length) return;
    const value = draft.value.trim();
    if (!value) return;
    try {
      if (draft.kind === "merge") {
        await tagOperations.mergeTags(names, value);
      } else {
        await tagOperations.create("group", value);
        await window.pond.query("tagGroups.addTags", {
          tags: names,
          group: value,
        });
      }
      clear();
    } catch (error) {
      notify({
        id: "tag-bulk",
        title:
          draft.kind === "merge"
            ? "Couldn't Merge Tags"
            : "Couldn't Create Group",
        description: errorCopy(error, "Try again."),
      });
    }
  }

  return (
    <DataTable.ActionBar className={styles["action-bar"]}>
      {(selection) => {
        const names = [
          ...new Set(selection.ids.flatMap((id) => tagNameById.get(id) ?? [])),
        ];
        const count = names.length;
        if (!count) return null;
        function clear() {
          setDraft(null);
          selection.clear();
        }
        return (
          <>
            <span className={styles["selection-count"]}>{count} selected</span>
            <DataTable.ActionBarDivider />
            {draft ? (
              <form
                className={styles.field}
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitDraft(names, clear);
                }}
              >
                <Input.Root size="sm">
                  <Input.Field
                    aria-label={
                      draft.kind === "merge" ? "Target tag" : "Group name"
                    }
                    placeholder={
                      draft.kind === "merge" ? "Target tag" : "Group name"
                    }
                    value={draft.value}
                    autoFocus
                    onValueChange={(value) =>
                      setDraft((current) =>
                        current ? { ...current, value } : current,
                      )
                    }
                  />
                </Input.Root>
                <Button size="sm" type="submit">
                  {draft.kind === "merge" ? "Merge" : "Create"}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant="secondary"
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDraft({ kind: "merge", value: "" })}
                >
                  Merge
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDraft({ kind: "group", value: "" })}
                >
                  Group
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => confirmBulkDelete(names, clear)}
            >
              Delete
            </Button>
            <Button size="sm" variant="secondary" onClick={clear}>
              Clear
            </Button>
          </>
        );
      }}
    </DataTable.ActionBar>
  );
}
