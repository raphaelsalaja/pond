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
import { $insertNodeToNearestRoot } from "@lexical/utils";
import { IconCalendarDate, IconNote } from "@pond/icons";
import { Menu } from "@pond/ui";
import {
  $createParagraphNode,
  $createTextNode,
  $isParagraphNode,
  COMMAND_PRIORITY_NORMAL,
} from "lexical";
import type { LexicalNode, TextNode } from "lexical";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType, MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { pool } from "@/features/saves/state/pool";
import { $createSaveEmbedNode } from "../save-embed";
import { $createSaveMentionNode } from "../save-mention";
import styles from "./styles.module.css";

const LIMIT = 8;
const DAY = 24 * 60 * 60 * 1000;

class MentionOption extends MenuOption {
  label: string;
  glyph: ComponentType;
  insert: () => LexicalNode;
  block: boolean;

  constructor(
    key: string,
    label: string,
    glyph: ComponentType,
    insert: () => LexicalNode,
    block = false,
  ) {
    super(key);
    this.label = label;
    this.glyph = glyph;
    this.insert = insert;
    this.block = block;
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

/** What `/save` and a query read as; the slash menu's Embed Save writes it. */
export const SAVE_EMBED_COMMAND = "/save ";

/** `/save ` then a title picks a Save to embed. The title may hold spaces. */
function embedTrigger(text: string): MenuTextMatch | null {
  const match = /(?:^|\s)\/save ([^\n]{0,40})$/.exec(text);
  if (!match) return null;
  const query = match[1] ?? "";
  return {
    leadOffset:
      match.index + match[0].length - query.length - SAVE_EMBED_COMMAND.length,
    matchingString: query,
    replaceableString: `${SAVE_EMBED_COMMAND}${query}`,
  };
}

/** An embed takes its own block: it fills an empty line, or goes after the line it was typed on. */
function $insertBlock(node: TextNode | null, block: LexicalNode): void {
  const line = node?.getTopLevelElement() ?? null;
  node?.remove();
  if (line && $isParagraphNode(line) && line.getTextContent().trim() === "") {
    line.replace(block);
  } else if (line) {
    line.insertAfter(block);
  } else {
    $insertNodeToNearestRoot(block);
  }
  const next = block.getNextSibling();
  if (next) {
    next.selectStart();
    return;
  }
  const paragraph = $createParagraphNode();
  block.insertAfter(paragraph);
  paragraph.select();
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

/** Typing @ or [[ links another Save or a date into the Note; `/save` embeds one. */
export function MentionMenu({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const [saveIds, setSaveIds] = useState<Array<string>>([]);
  const [embed, setEmbed] = useState(false);
  const atTrigger = useBasicTypeaheadTriggerMatch("@", {
    minLength: 0,
    maxLength: 40,
  });
  const trigger = useCallback<TriggerFn>(
    (text, target) => {
      const match = embedTrigger(text);
      setEmbed(match !== null);
      return match ?? wikiTrigger(text) ?? atTrigger(text, target);
    },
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
        embed
          ? new MentionOption(
              `embed:${id}`,
              title,
              IconNote,
              () => $createSaveEmbedNode(id, title),
              true,
            )
          : new MentionOption(`save:${id}`, title, IconNote, () =>
              $createSaveMentionNode(id, title),
            ),
      ];
    });
    if (embed) return saves;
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
  }, [embed, query, saveIds]);

  const onSelect = useCallback(
    (option: MentionOption, node: TextNode | null, close: () => void) => {
      editor.update(() => {
        const inserted = option.insert();
        if (option.block) {
          $insertBlock(node, inserted);
          return;
        }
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
              <Menu.Surface
                className={styles.menu}
                aria-label={embed ? "Embed a Save" : "Mentions"}
              >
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
