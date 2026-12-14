import {
  IconArrowAnticlockwiseText,
  IconArrowLeft,
  IconArrowRight,
  IconCode,
  IconCopy,
  IconDots,
  IconFileExport,
  IconKey,
  IconLock,
  IconMagnifier,
  IconPinTack,
  IconPrint,
  IconSidebarLeft,
  IconTextA,
  IconWindowShare,
} from "@pond/icons";
import { Input, Menu, Tooltip } from "@pond/ui";
import { isLockedNote } from "@shared/locked-note";
import { useEffect, useState } from "react";
import type { RefObject } from "react";
import { ViewerHud } from "@/features/saves/components/viewers/hud";
import { exportFile, openDefaultApp } from "@/features/saves/lib/actions";
import {
  useNoteLockStatus,
  useNoteLockTouchId,
} from "@/features/saves/state/note-lock";
import type { Save } from "@/features/saves/types";
import { platformGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import { documentStats } from "../document-stats";
import { clearMatches, findRanges, paintMatches } from "../find";
import {
  LockNoteDialog,
  lockNotesNow,
  lockOpenNote,
  removeLock,
  setTouchId,
} from "../locked-note";
import { printNote } from "../print";
import { NoteVersionsDialog } from "../versions";
import styles from "./styles.module.css";

export interface NoteMenuProps {
  save: Save;
  title: string;
  /** The whole Markdown file, as Copy Markdown copies it. */
  markdown: string;
  fileIndex: number;
  editable: boolean;
  locked: boolean;
  onLockedChange: (locked: boolean) => void;
  /** Whether the Note sits in the pane beside the Library. */
  docked: boolean;
  onDockedChange: (docked: boolean) => void;
  source: boolean;
  onSourceChange: (source: boolean) => void;
  outline: boolean;
  onOutlineChange: (outline: boolean) => void;
  onFind: () => void;
  documentRef: RefObject<HTMLElement | null>;
  /** Hands a restored version's text back to the editor, so it starts over from it. */
  onRestored: (markdown: string, frontmatter: string) => void;
}

/** Linear-style chrome: everything about the Note in one ••• menu. */
export function NoteMenu(props: NoteMenuProps) {
  const {
    save,
    title,
    markdown,
    fileIndex,
    editable,
    locked,
    docked,
    source,
    outline,
  } = props;
  const [viewer, patchViewer] = usePrefs("viewer");
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const lockStatus = useNoteLockStatus();
  const touchId = useNoteLockTouchId();
  const sealed = isLockedNote(save);
  const stats = documentStats(markdown);
  const label = "Note Options";
  return (
    <Menu.Root>
      <Tooltip label={label} side="bottom">
        <Menu.Trigger
          icon
          size="sm"
          variant="ghost"
          rounding="full"
          aria-label={label}
        >
          <IconDots />
        </Menu.Trigger>
      </Tooltip>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={8}>
          <Menu.Popup aria-label={label}>
            <Menu.List>
              <Menu.Group>
                <Menu.CheckboxItem
                  checked={outline}
                  disabled={source}
                  onCheckedChange={(next) => props.onOutlineChange(next)}
                >
                  <Menu.ItemIcon>
                    <IconSidebarLeft />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Show Outline</Menu.ItemLabel>
                  <Menu.CheckboxItemIndicator />
                </Menu.CheckboxItem>
                <Menu.Item disabled={source} onClick={() => props.onFind()}>
                  <Menu.ItemIcon>
                    <IconMagnifier />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Find in Note</Menu.ItemLabel>
                  <Menu.ItemKeyboard>
                    {platformGlyphs(["⌘", "F"])}
                  </Menu.ItemKeyboard>
                </Menu.Item>
                <Menu.CheckboxItem
                  checked={source}
                  onCheckedChange={(next) => props.onSourceChange(next)}
                >
                  <Menu.ItemIcon>
                    <IconCode />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Show Markdown</Menu.ItemLabel>
                  <Menu.CheckboxItemIndicator />
                </Menu.CheckboxItem>
                {editable ? (
                  <Menu.CheckboxItem
                    checked={locked}
                    onCheckedChange={(next) => props.onLockedChange(next)}
                  >
                    <Menu.ItemIcon>
                      <IconLock />
                    </Menu.ItemIcon>
                    <Menu.ItemLabel>Lock Editing</Menu.ItemLabel>
                    <Menu.CheckboxItemIndicator />
                  </Menu.CheckboxItem>
                ) : null}
                {editable && !sealed ? (
                  <Menu.Item
                    onClick={() => {
                      if (lockStatus?.unlocked) void lockOpenNote(save);
                      else setLockOpen(true);
                    }}
                  >
                    <Menu.ItemIcon>
                      <IconKey />
                    </Menu.ItemIcon>
                    <Menu.ItemLabel>Lock Note</Menu.ItemLabel>
                  </Menu.Item>
                ) : null}
                {sealed ? (
                  <>
                    <Menu.Item onClick={() => void lockNotesNow()}>
                      <Menu.ItemIcon>
                        <IconKey />
                      </Menu.ItemIcon>
                      <Menu.ItemLabel>Lock Now</Menu.ItemLabel>
                    </Menu.Item>
                    <Menu.Item onClick={() => void removeLock(save)}>
                      <Menu.ItemIcon>
                        <IconKey />
                      </Menu.ItemIcon>
                      <Menu.ItemLabel>Remove Lock</Menu.ItemLabel>
                    </Menu.Item>
                    {touchId !== "unavailable" && lockStatus?.unlocked ? (
                      <Menu.CheckboxItem
                        checked={touchId === "on"}
                        onCheckedChange={(next) => void setTouchId(next)}
                      >
                        <Menu.ItemIcon>
                          <IconKey />
                        </Menu.ItemIcon>
                        <Menu.ItemLabel>Unlock With Touch ID</Menu.ItemLabel>
                        <Menu.CheckboxItemIndicator />
                      </Menu.CheckboxItem>
                    ) : null}
                  </>
                ) : null}
                <Menu.CheckboxItem
                  checked={docked}
                  onCheckedChange={(next) => props.onDockedChange(next)}
                >
                  <Menu.ItemIcon>
                    <IconPinTack />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Dock Beside Library</Menu.ItemLabel>
                  <Menu.CheckboxItemIndicator />
                </Menu.CheckboxItem>
              </Menu.Group>
              <Menu.Separator />
              <Menu.Group>
                <ChoiceSubmenu
                  label="Typeface"
                  choices={TYPEFACES}
                  value={viewer.noteTypeface}
                  onChange={(noteTypeface) =>
                    void patchViewer({ noteTypeface })
                  }
                />
                <ChoiceSubmenu
                  label="Text Size"
                  choices={TEXT_SIZES}
                  value={viewer.noteTextSize}
                  onChange={(noteTextSize) =>
                    void patchViewer({ noteTextSize })
                  }
                />
                <Menu.CheckboxItem
                  checked={viewer.noteWidth === "full"}
                  onCheckedChange={(next) =>
                    void patchViewer({ noteWidth: next ? "full" : "readable" })
                  }
                >
                  <Menu.ItemIcon>
                    <IconTextA />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Full Width</Menu.ItemLabel>
                  <Menu.CheckboxItemIndicator />
                </Menu.CheckboxItem>
              </Menu.Group>
              <Menu.Separator />
              <Menu.Group>
                {editable ? (
                  <Menu.Item onClick={() => setVersionsOpen(true)}>
                    <Menu.ItemIcon>
                      <IconArrowAnticlockwiseText />
                    </Menu.ItemIcon>
                    <Menu.ItemLabel>Version History</Menu.ItemLabel>
                  </Menu.Item>
                ) : null}
                <Menu.Item
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(markdown)
                      .then(() =>
                        notify({ id: "note-copy", title: "Copied Markdown" }),
                      );
                  }}
                >
                  <Menu.ItemIcon>
                    <IconCopy />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Copy Markdown</Menu.ItemLabel>
                </Menu.Item>
                <Menu.Item
                  disabled={source}
                  onClick={() => {
                    const element = props.documentRef.current;
                    if (element) printNote(element, title);
                  }}
                >
                  <Menu.ItemIcon>
                    <IconPrint />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>Print</Menu.ItemLabel>
                </Menu.Item>
                {fileIndex >= 0 ? (
                  <>
                    <Menu.Item
                      onClick={() => void openDefaultApp(save, fileIndex)}
                    >
                      <Menu.ItemIcon>
                        <IconWindowShare />
                      </Menu.ItemIcon>
                      <Menu.ItemLabel>Open in Default App</Menu.ItemLabel>
                    </Menu.Item>
                    <Menu.Item onClick={() => void exportFile(save, fileIndex)}>
                      <Menu.ItemIcon>
                        <IconFileExport />
                      </Menu.ItemIcon>
                      <Menu.ItemLabel>Export Original</Menu.ItemLabel>
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.Group>
              <Menu.Separator />
              <p className={styles.stats}>
                {stats.words.toLocaleString()}{" "}
                {stats.words === 1 ? "word" : "words"} ·{" "}
                {stats.characters.toLocaleString()} characters
                {stats.minutes ? ` · ${stats.minutes} min read` : ""}
              </p>
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
      {lockOpen ? (
        <LockNoteDialog save={save} onClose={() => setLockOpen(false)} />
      ) : null}
      {versionsOpen ? (
        <NoteVersionsDialog
          save={save}
          markdown={markdown}
          onClose={() => setVersionsOpen(false)}
          onRestored={props.onRestored}
        />
      ) : null}
    </Menu.Root>
  );
}

function ChoiceSubmenu<Value extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: ReadonlyArray<{ value: Value; label: string }>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger>
        <Menu.ItemIcon>
          <IconTextA />
        </Menu.ItemIcon>
        <Menu.ItemLabel>{label}</Menu.ItemLabel>
        <Menu.SecondaryLabel>
          {choices.find((choice) => choice.value === value)?.label}
        </Menu.SecondaryLabel>
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner side="inline-end" align="start" sideOffset={4}>
          <Menu.Popup aria-label={label}>
            <Menu.List>
              <Menu.RadioGroup
                value={value}
                onValueChange={(next) => {
                  const choice = choices.find((item) => item.value === next);
                  if (choice) onChange(choice.value);
                }}
              >
                {choices.map((choice) => (
                  <Menu.RadioItem key={choice.value} value={choice.value}>
                    <Menu.ItemLabel>{choice.label}</Menu.ItemLabel>
                    <Menu.RadioItemIndicator />
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

export function NoteFind({
  documentRef,
  markdown,
  onClose,
}: {
  documentRef: RefObject<HTMLElement | null>;
  markdown: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [ranges, setRanges] = useState<Array<Range>>([]);

  /** The text changes as the reader types, so matches are found again from the page. */
  useEffect(() => {
    const root = documentRef.current;
    setRanges(root ? findRanges(root, query) : []);
  }, [documentRef, markdown, query]);

  const current = ranges.length ? Math.min(index, ranges.length - 1) : 0;

  useEffect(() => {
    const reduce = document.documentElement.dataset.reduceMotion !== undefined;
    paintMatches(ranges, current, reduce);
  }, [current, ranges]);

  useEffect(() => clearMatches, []);

  const step = (delta: number) => {
    if (!ranges.length) return;
    setIndex((current + delta + ranges.length) % ranges.length);
  };

  return (
    <form
      className={styles.find}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        step(1);
      }}
    >
      <Input.Root size="sm" variant="secondary">
        <Input.Field
          autoFocus
          value={query}
          aria-label="Find in Note"
          placeholder="Find"
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "Enter" && event.shiftKey) {
              event.preventDefault();
              step(-1);
            }
          }}
        />
      </Input.Root>
      <span className={styles.count} aria-live="polite">
        {ranges.length
          ? `${current + 1} / ${ranges.length}`
          : query.trim()
            ? "No results"
            : ""}
      </span>
      <ViewerHud.Tool
        label="Previous Match"
        disabled={!ranges.length}
        onClick={() => step(-1)}
      >
        <IconArrowLeft />
      </ViewerHud.Tool>
      <ViewerHud.Tool
        label="Next Match"
        disabled={!ranges.length}
        onClick={() => step(1)}
      >
        <IconArrowRight />
      </ViewerHud.Tool>
    </form>
  );
}

const TYPEFACES = [
  { value: "sans", label: "Sans" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Mono" },
] as const;

const TEXT_SIZES = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
] as const;
