import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption,
  useBasicTypeaheadTriggerMatch,
} from "@lexical/react/LexicalTypeaheadMenuPlugin";
import type {
  MenuTextMatch,
  TriggerFn,
} from "@lexical/react/LexicalTypeaheadMenuPlugin";
import { IconCalendarDate, IconNote } from "@pond/icons";
import { Menu } from "@pond/ui";
import { $createTextNode, COMMAND_PRIORITY_NORMAL } from "lexical";
import type { LexicalNode, TextNode } from "lexical";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType, MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { pool } from "@/features/saves/state/pool";
import { $createSaveMentionNode } from "../save-mention";
import styles from "./styles.module.css";

const LIMIT = 8;
const DAY = 24 * 60 * 60 * 1000;

class MentionOption extends MenuOption {
  label: string;
  glyph: ComponentType;
  insert: () => LexicalNode;

  constructor(
    key: string,
    label: string,
    glyph: ComponentType,
    insert: () => LexicalNode,
  ) {
    super(key);
    this.label = label;
    this.glyph = glyph;
    this.insert = insert;
  }
}

function formatDay(offset: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(Date.now() + offset * DAY),
  );
}

const DATES = [
  { key: "today", label: "Today", offset: 0 },
  { key: "tomorrow", label: "Tomorrow", offset: 1 },
  { key: "yesterday", label: "Yesterday", offset: -1 },
] as const;

/** Saves whose text matches, newest first when nothing is typed yet. */
async function findSaves(
  query: string,
  exclude: string,
): Promise<Array<string>> {
  const q = query.trim();
  const ids = q
    ? (await window.pond.query("saves.searchFts", { q, limit: LIMIT + 1 })).ids
    : (
        await window.pond.query("saves.listPage", { limit: LIMIT + 1 })
      ).rows.map((row) => row.id);
  const kept = ids.filter((id) => id !== exclude).slice(0, LIMIT);
  await ensureSaves(kept);
  return kept;
}

/**
 * `[[` then a title, the way other notes apps link a page. The title may hold
 * spaces; a `]` or a new line ends it.
 */
function wikiTrigger(text: string): MenuTextMatch | null {
  const match = /(?:^|[\s(])\[\[([^\]\n]{0,40})$/.exec(text);
  if (!match) return null;
  const query = match[1] ?? "";
  return {
    leadOffset: match.index + match[0].length - query.length - 2,
    matchingString: query,
    replaceableString: `[[${query}`,
  };
}

/** Typing @ or [[ links another Save or a date into the Note. */
export function MentionMenu({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const [saveIds, setSaveIds] = useState<Array<string>>([]);
  const atTrigger = useBasicTypeaheadTriggerMatch("@", {
    minLength: 0,
    maxLength: 40,
  });
  const trigger = useCallback<TriggerFn>(
    (text, target) => wikiTrigger(text) ?? atTrigger(text, target),
    [atTrigger],
  );

  useEffect(() => {
    if (query === null) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void findSaves(query, saveId)
        .then((ids) => {
          if (live) setSaveIds(ids);
        })
        .catch(() => {
          if (live) setSaveIds([]);
        });
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, saveId]);

  const options = useMemo(() => {
    if (query === null) return [];
    const term = query.toLowerCase();
    const saves = saveIds.flatMap((id) => {
      const save = pool.get(id);
      if (!save) return [];
      const title = displayTitleForSave(save) || "Untitled";
      return [
        new MentionOption(`save:${id}`, title, IconNote, () =>
          $createSaveMentionNode(id, title),
        ),
      ];
    });
    const dates = DATES.flatMap((date) =>
      !term || date.label.toLowerCase().startsWith(term)
        ? [
            new MentionOption(
              `date:${date.key}`,
              date.label,
              IconCalendarDate,
              () => $createTextNode(formatDay(date.offset)),
            ),
          ]
        : [],
    );
    return [...saves, ...dates];
  }, [query, saveIds]);

  const onSelect = useCallback(
    (option: MentionOption, node: TextNode | null, close: () => void) => {
      editor.update(() => {
        const inserted = option.insert();
        if (node) node.replace(inserted);
        inserted.selectNext();
      });
      close();
    },
    [editor],
  );

  return (
    <LexicalTypeaheadMenuPlugin<MentionOption>
      options={options}
      triggerFn={trigger}
      onQueryChange={setQuery}
      commandPriority={COMMAND_PRIORITY_NORMAL}
      preselectFirstItem
      onSelectOption={(option, nodeToReplace, closeMenu) =>
        onSelect(option, nodeToReplace, closeMenu)
      }
      menuRenderFn={(anchor, itemProps) =>
        anchor.current && options.length > 0
          ? createPortal(
              <Menu.Surface className={styles.menu} aria-label="Mentions">
                <div className={styles.list} data-scroll-fade="vertical">
                  {options.map((option, index) => {
                    const Icon = option.glyph;
                    const active = itemProps.selectedIndex === index;
                    return (
                      <Menu.Row
                        key={option.key}
                        id={`note-mention-${index}`}
                        ref={(element) => option.setRefElement(element)}
                        role="option"
                        aria-selected={active}
                        tabIndex={-1}
                        highlighted={active}
                        onMouseDown={(event: ReactMouseEvent) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onMouseEnter={() =>
                          itemProps.setHighlightedIndex(index)
                        }
                        onClick={() => itemProps.selectOptionAndCleanUp(option)}
                      >
                        <Menu.ItemIcon>
                          <Icon />
                        </Menu.ItemIcon>
                        <Menu.ItemLabel>{option.label}</Menu.ItemLabel>
                      </Menu.Row>
                    );
                  })}
                </div>
              </Menu.Surface>,
              anchor.current,
            )
          : null
      }
    />
  );
}
