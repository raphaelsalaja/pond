import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption,
} from "@lexical/react/LexicalTypeaheadMenuPlugin";
import type { MenuTextMatch } from "@lexical/react/LexicalTypeaheadMenuPlugin";
import {
  IconBlockquote,
  IconBookmark,
  IconBulletList,
  IconCalculator,
  IconCalendarDate,
  IconCamera,
  IconCaretMinimize,
  IconCheckList,
  IconCode2,
  IconGif,
  IconHeading1,
  IconHeading2,
  IconHeading3,
  IconHeading4,
  IconImage,
  IconLightbulb,
  IconMinus,
  IconOrderedList,
  IconPaperclip,
  IconSquareCode,
  IconTable,
  IconVideo,
} from "@pond/icons";
import { Menu } from "@pond/ui";
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_NORMAL,
} from "lexical";
import type { TextNode } from "lexical";
import { useCallback, useMemo, useState } from "react";
import type {
  ComponentType,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IS_MAC } from "@/shared/lib/platform";
import { platformGlyphs } from "@/shared/lib/shortcuts";
import {
  $applyNoteBlock,
  $insertNoteTable,
  $insertToday,
  insertNoteFiles,
  insertNoteScreenshot,
  promptYouTube,
} from "../commands";
import type { NoteBlock } from "../commands";
import { SAVE_EMBED_COMMAND } from "../mention-menu";
import styles from "./styles.module.css";

type SlashKind =
  | NoteBlock
  | "media"
  | "screenshot"
  | "gif"
  | "files"
  | "youtube"
  | "save"
  | "table"
  | "date";

class SlashOption extends MenuOption {
  label: string;
  shortcut: Array<string> | undefined;
  glyph: ComponentType;
  kind: SlashKind;
  keywords: string;

  constructor(opts: {
    key: string;
    label: string;
    shortcut?: Array<string>;
    glyph: ComponentType;
    kind: SlashKind;
    keywords?: string;
  }) {
    super(opts.key);
    this.label = opts.label;
    this.shortcut = opts.shortcut;
    this.glyph = opts.glyph;
    this.kind = opts.kind;
    this.keywords = opts.keywords ?? "";
  }
}

const GROUPS: Array<Array<SlashOption>> = [
  [
    new SlashOption({
      key: "h1",
      label: "Heading 1",
      shortcut: ["⌘", "⌥", "1"],
      glyph: IconHeading1,
      kind: "h1",
      keywords: "#",
    }),
    new SlashOption({
      key: "h2",
      label: "Heading 2",
      shortcut: ["⌘", "⌥", "2"],
      glyph: IconHeading2,
      kind: "h2",
      keywords: "##",
    }),
    new SlashOption({
      key: "h3",
      label: "Heading 3",
      shortcut: ["⌘", "⌥", "3"],
      glyph: IconHeading3,
      kind: "h3",
      keywords: "###",
    }),
    new SlashOption({
      key: "h4",
      label: "Heading 4",
      shortcut: ["⌘", "⌥", "4"],
      glyph: IconHeading4,
      kind: "h4",
      keywords: "####",
    }),
  ],
  [
    new SlashOption({
      key: "bullet",
      label: "Bulleted List",
      shortcut: ["⌘", "⇧", "8"],
      glyph: IconBulletList,
      kind: "bullet",
      keywords: "-",
    }),
    new SlashOption({
      key: "number",
      label: "Numbered List",
      shortcut: ["⌘", "⇧", "9"],
      glyph: IconOrderedList,
      kind: "number",
      keywords: "1.",
    }),
    new SlashOption({
      key: "check",
      label: "Checklist",
      shortcut: ["⌘", "⇧", "7"],
      glyph: IconCheckList,
      kind: "check",
      keywords: "[] todo",
    }),
  ],
  [
    new SlashOption({
      key: "media",
      label: "Insert Media",
      glyph: IconImage,
      kind: "media",
      keywords: "image photo",
    }),
    ...(IS_MAC
      ? [
          new SlashOption({
            key: "screenshot",
            label: "Insert Screenshot",
            glyph: IconCamera,
            kind: "screenshot",
            keywords: "capture screen",
          }),
        ]
      : []),
    new SlashOption({
      key: "gif",
      label: "Insert GIF",
      glyph: IconGif,
      kind: "gif",
    }),
    new SlashOption({
      key: "files",
      label: "Attach Files",
      shortcut: ["⌘", "⇧", "U"],
      glyph: IconPaperclip,
      kind: "files",
    }),
    new SlashOption({
      key: "youtube",
      label: "YouTube",
      glyph: IconVideo,
      kind: "youtube",
      keywords: "video embed",
    }),
    new SlashOption({
      key: "save",
      label: "Embed Save",
      glyph: IconBookmark,
      kind: "save",
      keywords: "card image video library",
    }),
  ],
  [
    new SlashOption({
      key: "quote",
      label: "Blockquote",
      shortcut: ["⌥", "⇧", "."],
      glyph: IconBlockquote,
      kind: "quote",
      keywords: ">",
    }),
    new SlashOption({
      key: "callout",
      label: "Callout",
      glyph: IconLightbulb,
      kind: "callout",
      keywords: "note tip warning alert",
    }),
    new SlashOption({
      key: "collapse",
      label: "Collapsible Section",
      shortcut: ["⌘", "⇧", "6"],
      glyph: IconCaretMinimize,
      kind: "collapse",
      keywords: ">>> toggle",
    }),
    new SlashOption({
      key: "code",
      label: "Code Block",
      shortcut: ["⌘", "⇧", "\\"],
      glyph: IconCode2,
      kind: "code",
      keywords: "```",
    }),
    new SlashOption({
      key: "table",
      label: "Table",
      glyph: IconTable,
      kind: "table",
      keywords: "grid gfm |--",
    }),
    new SlashOption({
      key: "hr",
      label: "Divider",
      shortcut: ["⌘", "⇧", "-"],
      glyph: IconMinus,
      kind: "hr",
      keywords: "--- ___ horizontal rule",
    }),
    new SlashOption({
      key: "date",
      label: "Date",
      glyph: IconCalendarDate,
      kind: "date",
      keywords: "today",
    }),
    new SlashOption({
      key: "diagram",
      label: "Diagram",
      glyph: IconSquareCode,
      kind: "diagram",
      keywords: "mermaid",
    }),
    new SlashOption({
      key: "math",
      label: "LaTeX Math Block",
      glyph: IconCalculator,
      kind: "math",
      keywords: "equation katex formula",
    }),
  ],
];

function slashTrigger(text: string): MenuTextMatch | null {
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(text);
  if (!match) return null;
  const query = match[1] ?? "";
  return {
    leadOffset: match.index + match[0].length - query.length - 1,
    matchingString: query,
    replaceableString: `/${query}`,
  };
}

function matchesQuery(item: SlashOption, term: string): boolean {
  if (!term) return true;
  return (
    item.label.toLowerCase().includes(term) ||
    item.keywords.toLowerCase().includes(term) ||
    item.key.includes(term) ||
    (item.shortcut?.join("").toLowerCase().includes(term) ?? false)
  );
}

export function SlashMenu() {
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const groups = useMemo(() => {
    if (query === null) return [];
    const term = query.toLowerCase();
    return GROUPS.flatMap((group) => {
      const items = group.filter((item) => matchesQuery(item, term));
      return items.length > 0 ? [items] : [];
    });
  }, [query]);
  const options = useMemo(() => groups.flat(), [groups]);

  const onSelect = useCallback(
    (option: SlashOption, node: TextNode | null, close: () => void) => {
      editor.update(() => {
        node?.remove();
        switch (option.kind) {
          case "media":
          case "screenshot":
          case "gif":
          case "files":
          case "youtube":
            return;
          case "table":
            $insertNoteTable();
            return;
          case "date":
            $insertToday();
            return;
          case "save": {
            const selection = $getSelection();
            if ($isRangeSelection(selection)) {
              selection.insertText(SAVE_EMBED_COMMAND);
            }
            return;
          }
          default:
            $applyNoteBlock(option.kind);
        }
      });
      close();
      switch (option.kind) {
        case "media":
        case "gif":
        case "files":
          void insertNoteFiles(editor, option.kind);
          return;
        case "screenshot":
          void insertNoteScreenshot(editor);
          return;
        case "youtube":
          promptYouTube(editor);
          break;
        default:
          break;
      }
    },
    [editor],
  );

  return (
    <LexicalTypeaheadMenuPlugin<SlashOption>
      options={options}
      triggerFn={slashTrigger}
      onQueryChange={setQuery}
      commandPriority={COMMAND_PRIORITY_NORMAL}
      preselectFirstItem
      onSelectOption={(option, nodeToReplace, closeMenu) =>
        onSelect(option, nodeToReplace, closeMenu)
      }
      menuRenderFn={(anchor, itemProps) =>
        anchor.current && options.length > 0
          ? createPortal(
              <SlashSurface>
                {groups.map((group, groupIndex) => (
                  <Menu.Group key={group[0]?.key ?? groupIndex}>
                    {groupIndex > 0 ? <Menu.Separator /> : null}
                    {group.map((option) => {
                      const Icon = option.glyph;
                      const index = options.indexOf(option);
                      const active = itemProps.selectedIndex === index;
                      return (
                        <Menu.Row
                          key={option.key}
                          id={`note-slash-${option.key}`}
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
                          onClick={() =>
                            itemProps.selectOptionAndCleanUp(option)
                          }
                        >
                          <Menu.ItemIcon>
                            <Icon />
                          </Menu.ItemIcon>
                          <Menu.ItemLabel>{option.label}</Menu.ItemLabel>
                          {option.shortcut ? (
                            <Menu.ItemKeyboard>
                              {platformGlyphs(option.shortcut)}
                            </Menu.ItemKeyboard>
                          ) : null}
                        </Menu.Row>
                      );
                    })}
                  </Menu.Group>
                ))}
              </SlashSurface>,
              anchor.current,
            )
          : null
      }
    />
  );
}

function SlashSurface({ children }: { children: ReactNode }) {
  return (
    <Menu.Surface className={styles.slash} aria-label="Commands">
      <div className={styles.commands} data-scroll-fade="vertical">
        {children}
      </div>
    </Menu.Surface>
  );
}
