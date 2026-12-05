import {
  IconArrowLeft,
  IconArrowRight,
  IconCode,
  IconCopy,
  IconLock,
  IconMagnifier,
  IconPrint,
  IconSidebarLeft,
  IconTextA,
} from "@pond/icons";
import { Button, Input, Popover, Toggle, ToggleGroup, Tooltip } from "@pond/ui";
import { useEffect, useId, useState } from "react";
import type { RefObject } from "react";
import { ViewerHud } from "@/features/saves/components/viewers/hud";
import { OriginalFileActions } from "@/features/saves/components/viewers/original-file-actions";
import { ViewerToolbarGroups } from "@/features/saves/components/viewers/viewer-toolbar-groups";
import type { Save } from "@/features/saves/types";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import { documentStats } from "../document-stats";
import { clearMatches, findRanges, paintMatches } from "../find";
import { printNote } from "../print";
import styles from "./styles.module.css";

export interface NoteToolbarProps {
  save: Save;
  title: string;
  /** The whole Markdown file, as Copy Markdown copies it. */
  markdown: string;
  fileIndex: number;
  editable: boolean;
  locked: boolean;
  onLockedChange: (locked: boolean) => void;
  source: boolean;
  onSourceChange: (source: boolean) => void;
  outline: boolean;
  onOutlineChange: (outline: boolean) => void;
  finding: boolean;
  onFindingChange: (finding: boolean) => void;
  documentRef: RefObject<HTMLElement | null>;
}

export function NoteToolbar(props: NoteToolbarProps) {
  const {
    save,
    title,
    markdown,
    fileIndex,
    editable,
    locked,
    source,
    outline,
    finding,
  } = props;
  return (
    <ViewerToolbarGroups
      controls={
        <>
          <ViewerHud.Tool
            label="Outline"
            pressed={outline}
            disabled={source}
            onClick={() => props.onOutlineChange(!outline)}
          >
            <IconSidebarLeft />
          </ViewerHud.Tool>
          <ViewerHud.Tool
            label="Find in Note"
            shortcut="⌘F"
            pressed={finding}
            disabled={source}
            onClick={() => props.onFindingChange(!finding)}
          >
            <IconMagnifier />
          </ViewerHud.Tool>
          {finding && !source ? (
            <NoteFind
              documentRef={props.documentRef}
              markdown={markdown}
              onClose={() => props.onFindingChange(false)}
            />
          ) : null}
          <AppearancePopover markdown={markdown} />
          <ViewerHud.Tool
            label={source ? "Show Formatted" : "Show Markdown"}
            pressed={source}
            onClick={() => props.onSourceChange(!source)}
          >
            <IconCode />
          </ViewerHud.Tool>
          {editable ? (
            <ViewerHud.Tool
              label={locked ? "Unlock Editing" : "Lock Editing"}
              pressed={locked}
              onClick={() => props.onLockedChange(!locked)}
            >
              <IconLock />
            </ViewerHud.Tool>
          ) : null}
        </>
      }
      actions={
        <>
          <ViewerHud.Tool
            label="Copy Markdown"
            onClick={() => {
              void navigator.clipboard
                .writeText(markdown)
                .then(() =>
                  notify({ id: "note-copy", title: "Copied Markdown" }),
                );
            }}
          >
            <IconCopy />
          </ViewerHud.Tool>
          <ViewerHud.Tool
            label="Print"
            disabled={source}
            onClick={() => {
              const element = props.documentRef.current;
              if (element) printNote(element, title);
            }}
          >
            <IconPrint />
          </ViewerHud.Tool>
          {fileIndex >= 0 ? (
            <OriginalFileActions save={save} fileIndex={fileIndex} />
          ) : null}
        </>
      }
    />
  );
}

function NoteFind({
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

const WIDTHS = [
  { value: "readable", label: "Readable" },
  { value: "full", label: "Full Width" },
] as const;

function AppearancePopover({ markdown }: { markdown: string }) {
  const [viewer, patchViewer] = usePrefs("viewer");
  const typefaceId = useId();
  const sizeId = useId();
  const widthId = useId();
  const stats = documentStats(markdown);
  const label = "Appearance";
  return (
    <Popover.Root>
      <Tooltip label={label} side="bottom">
        <Button
          render={<Popover.Trigger />}
          icon
          size="sm"
          variant="ghost"
          rounding="full"
          aria-label={label}
        >
          <IconTextA />
        </Button>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="center" sideOffset={8}>
          <Popover.Popup className={styles.popup} aria-label={label}>
            <div className={styles.row}>
              <span id={typefaceId} className={styles.label}>
                Typeface
              </span>
              <ToggleGroup
                aria-labelledby={typefaceId}
                value={[viewer.noteTypeface]}
                onValueChange={(value) => {
                  const next = TYPEFACES.find(
                    (item) => item.value === value[0],
                  );
                  if (next) void patchViewer({ noteTypeface: next.value });
                }}
              >
                {TYPEFACES.map((item) => (
                  <Toggle
                    key={item.value}
                    type="button"
                    size="sm"
                    value={item.value}
                  >
                    {item.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <div className={styles.row}>
              <span id={sizeId} className={styles.label}>
                Text Size
              </span>
              <ToggleGroup
                aria-labelledby={sizeId}
                value={[viewer.noteTextSize]}
                onValueChange={(value) => {
                  const next = TEXT_SIZES.find(
                    (item) => item.value === value[0],
                  );
                  if (next) void patchViewer({ noteTextSize: next.value });
                }}
              >
                {TEXT_SIZES.map((item) => (
                  <Toggle
                    key={item.value}
                    type="button"
                    size="sm"
                    value={item.value}
                  >
                    {item.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <div className={styles.row}>
              <span id={widthId} className={styles.label}>
                Width
              </span>
              <ToggleGroup
                aria-labelledby={widthId}
                value={[viewer.noteWidth]}
                onValueChange={(value) => {
                  const next = WIDTHS.find((item) => item.value === value[0]);
                  if (next) void patchViewer({ noteWidth: next.value });
                }}
              >
                {WIDTHS.map((item) => (
                  <Toggle
                    key={item.value}
                    type="button"
                    size="sm"
                    value={item.value}
                  >
                    {item.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <p className={styles.stats}>
              {stats.words.toLocaleString()}{" "}
              {stats.words === 1 ? "word" : "words"} ·{" "}
              {stats.characters.toLocaleString()} characters
              {stats.minutes ? ` · ${stats.minutes} min read` : ""}
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
