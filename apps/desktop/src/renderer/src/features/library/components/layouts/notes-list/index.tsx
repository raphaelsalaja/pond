import { IconAscendingSorting, IconDescendingSorting } from "@pond/icons";
import { Button } from "@pond/ui";
import { useMemo } from "react";
import { SavePackedGrid } from "@/features/library/components/layouts/packed-grid";
import { packList } from "@/features/library/components/layouts/packing";
import type { SortDir } from "@/features/library/hooks/use-filtered-saves";
import { useView } from "@/features/library/hooks/use-view";
import type { SortKey } from "@/features/library/hooks/use-view";
import { useDeferredGridWidth } from "@/features/library/state/shell-state";
import { NoteRowDateProvider } from "@/features/saves";
import type { Save } from "@/features/saves/types";
import styles from "./styles.module.css";

/** Tall enough for a title over one line of text. */
export const NOTE_ROW_HEIGHT = 60;

/** An order a Note list reads in. */
export interface NoteSort {
  key: SortKey;
  dir: SortDir;
}

/** The orders a Note list reads in, with the direction each starts in. */
export const NOTE_SORTS: ReadonlyArray<NoteSort & { label: string }> = [
  { key: "editedAt", label: "Last Edited", dir: "desc" },
  { key: "createdAt", label: "Created", dir: "desc" },
  { key: "title", label: "Title", dir: "asc" },
];

/** Picking the sort already in use flips it; picking another starts it in its own direction. */
export function nextNoteSort(current: NoteSort, key: SortKey): NoteSort {
  if (current.key === key) {
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  }
  return {
    key,
    dir: NOTE_SORTS.find((sort) => sort.key === key)?.dir ?? "desc",
  };
}

function NotesListHeader() {
  const { state, actions } = useView();
  return (
    <div className={styles.header} role="toolbar" aria-label="Sort Notes">
      {NOTE_SORTS.map(({ key, label }) => {
        const active = state.sort.key === key;
        return (
          <Button
            key={key}
            size="xs"
            variant="text"
            aria-pressed={active}
            aria-label={
              active
                ? `${label}, ${state.sort.dir === "asc" ? "Ascending" : "Descending"}`
                : label
            }
            onClick={() => actions.setSort(nextNoteSort(state.sort, key))}
          >
            {label}
            {active ? (
              state.sort.dir === "asc" ? (
                <IconAscendingSorting aria-hidden="true" />
              ) : (
                <IconDescendingSorting aria-hidden="true" />
              )
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}

interface NotesListViewProps {
  saves: ReadonlyArray<Save>;
  onEndReached?: () => void;
}

/** The Notes reading list: one virtualized row per Note, on the Library's own selection and preview. */
export function NotesListView({ saves, onEndReached }: NotesListViewProps) {
  const width = useDeferredGridWidth();
  const { state } = useView();
  const pack = useMemo(
    () =>
      packList(
        saves.map((save) => save.id),
        width,
        NOTE_ROW_HEIGHT,
        NOTE_ROW_HEIGHT,
      ),
    [saves, width],
  );
  return (
    <>
      <NotesListHeader />
      <NoteRowDateProvider
        value={state.sort.key === "createdAt" ? "created" : "edited"}
      >
        <SavePackedGrid
          layout="note"
          items={pack.items}
          totalHeight={pack.totalHeight}
          onEndReached={onEndReached}
        />
      </NoteRowDateProvider>
    </>
  );
}
