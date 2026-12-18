import { IconNote } from "@pond/icons";
import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { Dialog, PickerPanel, usePickerCursor } from "@pond/ui";
import { messages } from "@shared/i18n";
import { isLockedNote } from "@shared/locked-note";
import log from "electron-log/renderer";
import { useEffect, useState } from "react";
import type { RefObject } from "react";
import { z } from "zod";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { lockedNotes } from "../locked-notes";
import styles from "./styles.module.css";

const searchText = messages("search");

const LIMIT = 50;
const DELAY_MS = 60;

const PageSchema = z
  .object({ ids: z.array(z.string()).catch([]) })
  .catch({ ids: [] });

export interface NoteTarget {
  id: string;
  title: string;
  edited: string;
  locked: boolean;
}

/**
 * The Notes blocks can move into: local Notes in this Library, searched by
 * title and body in the main process so other Saves never use up the page.
 * Most recently edited first.
 */
async function findNoteTargets(
  query: string,
  sourceId: string,
): Promise<Array<NoteTarget>> {
  const keywords = query.trim();
  const page = PageSchema.parse(
    await window.pond.query("saves.queryPage", {
      query: EMPTY_QUERY,
      keywords: keywords || undefined,
      scope: { notes: true, source: "local" },
      sortKey: "editedAt",
      sortDir: "desc",
      limit: LIMIT + 1,
    }),
  );
  const ids = page.ids.filter((id) => id !== sourceId).slice(0, LIMIT);
  await ensureSaves(ids);
  const locked = lockedNotes();
  return ids.flatMap((id) => {
    const save: Save | undefined = pool.get(id);
    if (!save || save.deletedAt || save.source !== "local") return [];
    return [
      {
        id,
        title: displayTitleForSave(save),
        edited: relativeTimeFromMs(save.editedAt ?? save.createdAt),
        /** Lock Editing on this device, or a Note locked with the Lock Password: neither takes blocks. */
        locked: locked.has(id) || isLockedNote(save),
      },
    ];
  });
}

interface Results {
  query: string;
  targets: ReadonlyArray<NoteTarget>;
}

function targetId(target: NoteTarget): string {
  return target.id;
}

/** Picks the Note that selected blocks move to. Choosing one starts the move. */
export function NoteTargetPicker({
  sourceId,
  count,
  finalFocus,
  onPick,
  onClose,
}: {
  sourceId: string;
  count: number;
  /** Where focus goes back to when the picker closes. */
  finalFocus?: RefObject<HTMLElement | null>;
  onPick: (target: NoteTarget) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const trimmed = query.trim();

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        void findNoteTargets(trimmed, sourceId)
          .catch((cause: unknown) => {
            log.warn("[pond note] couldn't look up Notes", cause);
            return [];
          })
          .then((targets) => {
            if (!cancelled) setResults({ query: trimmed, targets });
          });
      },
      trimmed ? DELAY_MS : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed, sourceId]);

  const targets = results?.targets ?? [];

  function pick(target: NoteTarget) {
    if (target.locked) return;
    onPick(target);
  }

  const cursor = usePickerCursor({
    items: targets,
    getId: targetId,
    onActivate: pick,
  });

  const label =
    count === 1 ? "Move Block to Note" : `Move ${count} Blocks to Note`;

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup
          className={styles.popup}
          aria-label={label}
          finalFocus={finalFocus}
        >
          <PickerPanel.Surface className={styles.root}>
            <PickerPanel.Header>
              <PickerPanel.Search
                {...cursor.inputProps}
                aria-label="Search Notes"
                placeholder={searchText("placeholder")}
                value={query}
                autoFocus
                onChange={(event) => setQuery(event.target.value)}
              />
            </PickerPanel.Header>
            <PickerPanel.GroupLabel aria-hidden="true">
              {label}
            </PickerPanel.GroupLabel>
            <PickerPanel.Collection
              id={cursor.collectionId}
              className={styles.list}
              aria-label="Notes"
            >
              {targets.map((target) => (
                <PickerPanel.Item
                  {...cursor.getItemProps(target)}
                  key={target.id}
                  className={styles.row}
                  aria-disabled={target.locked || undefined}
                  aria-description={target.locked ? "Locked" : undefined}
                  data-disabled={target.locked || undefined}
                >
                  <PickerPanel.ItemIcon>
                    <IconNote />
                  </PickerPanel.ItemIcon>
                  <PickerPanel.ItemLabel title={target.title}>
                    {target.title}
                  </PickerPanel.ItemLabel>
                  <PickerPanel.ItemMeta>
                    {target.locked ? "Locked" : target.edited}
                  </PickerPanel.ItemMeta>
                </PickerPanel.Item>
              ))}
              {results && !targets.length ? (
                <PickerPanel.Empty>
                  {results.query ? "No matching Notes." : "No other Notes yet."}
                </PickerPanel.Empty>
              ) : null}
            </PickerPanel.Collection>
          </PickerPanel.Surface>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
