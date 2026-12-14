import { $isCodeNode } from "@lexical/code";
import { $isHorizontalRuleNode } from "@lexical/extension";
import { $isListItemNode, $isListNode } from "@lexical/list";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $isHeadingNode, $isQuoteNode, eventFiles } from "@lexical/rich-text";
import {
  calculateZoomLevel,
  isHTMLElement,
  mergeRegister,
} from "@lexical/utils";
import { IconGripDotsVertical } from "@pond/icons";
import { Button, Menu } from "@pond/ui";
import log from "electron-log/renderer";
import {
  $createNodeSelection,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isRootNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  KEY_DOWN_COMMAND,
} from "lexical";
import type { LexicalEditor, LexicalNode } from "lexical";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent } from "react";
import { createPortal } from "react-dom";
import { placeNewNote, showNewNote } from "@/features/saves/lib/create-note";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import { openSave } from "@/features/saves/lib/save-nav";
import { platformGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { appendBlocks } from "../block-selection/append";
import {
  $canonicalBlockOf,
  $isNestedListWrapper,
  $selectedCanonicalBlockKeys,
} from "../block-selection/blocks";
import { markdownFragmentFromBlocks } from "../block-selection/copy-markdown";
import { $duplicateBlocks } from "../block-selection/duplicate";
import { excerptBlocks } from "../block-selection/excerpt";
import { extractBlocks } from "../block-selection/extract";
import {
  $isCollapsibleContainerNode,
  $isCollapsibleContentNode,
} from "../collapsible";
import { $isImageNode } from "../image-node";
import { NoteTargetPicker } from "../note-target-picker";
import type { NoteTarget } from "../note-target-picker";
import { $isYouTubeNode } from "../youtube-node";
import {
  $canMoveBlock,
  $moveBlock,
  $moveBy,
  $moveNeighbor,
  $visibleSiblingPosition,
} from "./movement";
import styles from "./styles.module.css";

const GUTTER = 32;
const HANDLE = 4;
const LINE = 2;
const FORMAT = "application/x-lexical-drag-block";

function $isDraggable(node: LexicalNode): boolean {
  return (
    $isParagraphNode(node) ||
    $isHeadingNode(node) ||
    $isQuoteNode(node) ||
    $isCodeNode(node) ||
    ($isListItemNode(node) && !$isNestedListWrapper(node)) ||
    $isHorizontalRuleNode(node) ||
    $isImageNode(node) ||
    $isYouTubeNode(node) ||
    $isCollapsibleContainerNode(node)
  );
}

function $walkable(node: LexicalNode): boolean {
  return (
    $isListNode(node) ||
    $isListItemNode(node) ||
    $isCollapsibleContainerNode(node) ||
    $isCollapsibleContentNode(node)
  );
}

function $draggableKeys(): Array<string> {
  const keys: Array<string> = [];
  const walk = (node: LexicalNode) => {
    if ($isDraggable(node)) keys.push(node.getKey());
    if ($isElementNode(node) && ($isRootNode(node) || $walkable(node))) {
      for (const child of node.getChildren()) walk(child);
    }
  };
  walk($getRoot());
  return keys;
}

function $blockOf(node: LexicalNode | null | undefined): LexicalNode | null {
  let current = node ?? null;
  while (current && !$isRootNode(current)) {
    const parent: LexicalNode | null = current.getParent();
    if (
      $isDraggable(current) &&
      parent &&
      ($isRootNode(parent) || $walkable(parent))
    ) {
      return current;
    }
    current = parent;
  }
  return null;
}

function $selectedBlock(): LexicalNode | null {
  const selection = $getSelection();
  if ($isRangeSelection(selection)) return $blockOf(selection.anchor.getNode());
  if ($isNodeSelection(selection)) {
    const nodes = selection.getNodes();
    return nodes.length === 1 ? $blockOf(nodes[0]) : null;
  }
  return null;
}

function $selectedDuplicationKeys(): Array<string> {
  const canonical = $selectedCanonicalBlockKeys();
  if (canonical.length > 0) return canonical;
  const selection = $getSelection();
  if (!$isNodeSelection(selection)) return [];
  const nodes = selection.getNodes();
  const node = nodes.length === 1 ? nodes[0] : null;
  return node && $isDraggable(node) ? [node.getKey()] : [];
}

type Direction = -1 | 1;

function $movedLabel(block: LexicalNode): string {
  const position = $visibleSiblingPosition(block);
  return `Moved block to position ${position.index + 1} of ${position.total}.`;
}

const MOVE_UP_SHORTCUT = ["⌘", "⇧", "↑"];
const MOVE_DOWN_SHORTCUT = ["⌘", "⇧", "↓"];
const DUPLICATE_SHORTCUT = ["⌘", "D"];

interface BlockMenu {
  key: string;
  count: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

/** A writable local Note's blocks can move into a new Note. */
interface NoteExtraction {
  saveId: string;
  flush: () => Promise<boolean>;
}

interface CollapsedMargins {
  top: number;
  bottom: number;
}

function collapsedMargins(elem: HTMLElement): CollapsedMargins {
  const style = window.getComputedStyle(elem);
  const prev = elem.previousElementSibling
    ? Number.parseFloat(
        window.getComputedStyle(elem.previousElementSibling).marginBottom,
      )
    : 0;
  const next = elem.nextElementSibling
    ? Number.parseFloat(
        window.getComputedStyle(elem.nextElementSibling).marginTop,
      )
    : 0;
  return {
    top: Math.max(Number.parseFloat(style.marginTop), prev),
    bottom: Math.max(Number.parseFloat(style.marginBottom), next),
  };
}

function blockAtPoint(
  editor: LexicalEditor,
  anchor: HTMLElement,
  event: MouseEvent,
  edges = false,
): HTMLElement | null {
  const frame = anchor.getBoundingClientRect();
  let match: HTMLElement | null = null;
  let area = Number.POSITIVE_INFINITY;

  editor.getEditorState().read(() => {
    const keys = $draggableKeys();
    if (keys.length === 0) return;

    if (edges) {
      const firstKey = keys.at(0);
      const lastKey = keys.at(-1);
      const first = firstKey ? editor.getElementByKey(firstKey) : null;
      const last = lastKey ? editor.getElementByKey(lastKey) : null;
      if (first && event.clientY < first.getBoundingClientRect().top) {
        match = first;
        return;
      }
      if (last && event.clientY > last.getBoundingClientRect().bottom) {
        match = last;
        return;
      }
    }

    for (const key of keys) {
      const elem = editor.getElementByKey(key);
      if (!elem) continue;
      const zoom = calculateZoomLevel(elem);
      const x = event.clientX / zoom;
      const y = event.clientY / zoom;
      const box = elem.getBoundingClientRect();
      const margin = collapsedMargins(elem);
      const top = box.top - margin.top;
      const bottom = box.bottom + margin.bottom;
      if (x < frame.left || x > frame.right || y < top || y > bottom) continue;
      const next = (bottom - top) * (frame.right - frame.left);
      if (next < area) {
        match = elem;
        area = next;
      }
    }
  });

  return match;
}

function setHandle(
  target: HTMLElement | null,
  handle: HTMLElement,
  anchor: HTMLElement,
  zoom: number,
): void {
  if (!target) {
    handle.style.display = "none";
    return;
  }
  const box = target.getBoundingClientRect();
  const style = window.getComputedStyle(target);
  let height = Number.parseInt(style.lineHeight, 10);
  if (Number.isNaN(height)) height = box.height;
  const top =
    (box.top +
      (height - (handle.getBoundingClientRect().height || height)) / 2 -
      anchor.getBoundingClientRect().top) /
    zoom;
  handle.style.display = "flex";
  handle.style.opacity = "1";
  handle.style.transform = `translate(${HANDLE}px, ${top}px)`;
}

function setLine(
  line: HTMLElement,
  target: HTMLElement,
  mouseY: number,
  anchor: HTMLElement,
): void {
  const box = target.getBoundingClientRect();
  const frame = anchor.getBoundingClientRect();
  const margin = collapsedMargins(target);
  const top =
    (mouseY >= box.top
      ? box.bottom + margin.bottom / 2
      : box.top - margin.top / 2) -
    frame.top -
    LINE / 2;
  const left = GUTTER - HANDLE;
  line.style.transform = `translate(${left}px, ${top}px)`;
  line.style.width = `${frame.width - left * 2}px`;
  line.style.opacity = "1";
}

function styleBlock(
  block: HTMLElement,
  patch: Partial<Pick<CSSStyleDeclaration, "opacity" | "transform">>,
): void {
  Object.assign(block.style, patch);
}

/**
 * Excerpts of the extracted blocks now quote a Note they aren't from. Pond
 * offers to point them at the new Note, and never moves them unasked.
 */
function offerToMoveExcerpts(from: string, to: string, where: string): void {
  void window.pond
    .query("excerpts.extracted", { from, to })
    .then((ids) => {
      if (ids.length === 0) return;
      notify({
        id: "note-extract-excerpts",
        title:
          ids.length === 1
            ? "1 Excerpt quotes these blocks"
            : `${ids.length} Excerpts quote these blocks`,
        description: `Move them to ${where} so they find their passage.`,
        action: {
          label: "Move",
          onClick: () => void moveExcerpts(ids, to),
        },
      });
    })
    .catch((cause: unknown) => {
      log.warn("[pond note] couldn't check Excerpts after a move", cause);
    });
}

async function moveExcerpts(ids: Array<string>, to: string): Promise<void> {
  const result = await window.pond
    .query("excerpts.moveToSource", { ids, to })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "note-extract-excerpts",
      title: "Couldn't move the Excerpts",
      description: result?.error ?? "Try again.",
    });
    return;
  }
  const { token } = result;
  notify({
    id: "note-extract-excerpts",
    title:
      result.moved === 1 ? "Moved 1 Excerpt" : `Moved ${result.moved} Excerpts`,
    action: {
      label: "Undo",
      onClick: () => void window.pond.query("excerpts.undo", { token }),
    },
  });
}

type CanvasTarget = { kind: "new" } | { kind: "canvas"; id: string };

/** The Canvases an Excerpt of the blocks can go on, read when the submenu opens. */
function CanvasSubmenu({ onPick }: { onPick: (target: CanvasTarget) => void }) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger>
        <Menu.ItemLabel>Add to Canvas</Menu.ItemLabel>
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner
          side="inline-end"
          align="start"
          sideOffset={4}
          alignOffset={-6}
        >
          <Menu.Popup>
            {saveLibraryBridge.canvasesSnapshot().map((canvas) => (
              <Menu.Item
                key={canvas.id}
                onClick={() => onPick({ kind: "canvas", id: canvas.id })}
              >
                <Menu.ItemLabel>{canvas.name}</Menu.ItemLabel>
              </Menu.Item>
            ))}
            {saveLibraryBridge.canvasesSnapshot().length > 0 ? (
              <Menu.Separator />
            ) : null}
            <Menu.Item onClick={() => onPick({ kind: "new" })}>
              <Menu.ItemLabel>New Canvas</Menu.ItemLabel>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

function logPlacement(cause: unknown): void {
  log.warn("[pond note] couldn't show the new Note", cause);
}

export function DraggableBlockPlugin({
  anchor,
  extract = null,
  excerpt = null,
}: {
  anchor: HTMLElement;
  extract?: NoteExtraction | null;
  /** Lets blocks become an Excerpt of this Note. */
  excerpt?: NoteExtraction | null;
}) {
  const [editor] = useLexicalComposerContext();
  const handleRef = useRef<HTMLButtonElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const draggedKey = useRef<string | null>(null);
  const [block, setBlock] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<BlockMenu | null>(null);
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [appending, setAppending] = useState<ReadonlyArray<string> | null>(
    null,
  );
  /** The menu closes into the picker, so it must not pull focus back to the grip. */
  const closingIntoPicker = useRef(false);
  const menuOpen = useRef(false);
  const scroller = anchor.parentElement;

  useEffect(() => {
    menuOpen.current = open;
  }, [open]);

  const onMenu = useCallback((node: HTMLElement) => {
    return Boolean(handleRef.current?.contains(node));
  }, []);

  useEffect(() => {
    function onMove(event: MouseEvent) {
      if (menuOpen.current) return;
      const target = event.target;
      if (!isHTMLElement(target)) {
        setBlock(null);
        return;
      }
      if (onMenu(target)) return;
      setBlock(blockAtPoint(editor, anchor, event));
    }

    function onLeave() {
      if (menuOpen.current) return;
      setBlock(null);
    }

    scroller?.addEventListener("mousemove", onMove);
    scroller?.addEventListener("mouseleave", onLeave);
    return () => {
      scroller?.removeEventListener("mousemove", onMove);
      scroller?.removeEventListener("mouseleave", onLeave);
    };
  }, [anchor, editor, onMenu, scroller]);

  useEffect(() => {
    if (!handleRef.current) return;
    setHandle(
      block,
      handleRef.current,
      anchor,
      calculateZoomLevel(block ?? anchor),
    );
  }, [anchor, block]);

  useEffect(() => {
    return mergeRegister(
      editor.registerCommand(
        DRAGOVER_COMMAND,
        (event) => {
          if (!dragging.current) return false;
          const [files] = eventFiles(event);
          if (files) return false;
          if (!isHTMLElement(event.target)) return false;
          const key = draggedKey.current;
          const dragged = key ? $getNodeByKey(key) : null;
          const target = blockAtPoint(editor, anchor, event, true);
          const line = lineRef.current;
          if (!line) return false;
          if (!dragged || !target) {
            line.style.opacity = "0";
            return false;
          }
          const targetNode = $getNearestNodeFromDOMNode(target);
          if (!targetNode || !$canMoveBlock(dragged, targetNode)) {
            line.style.opacity = "0";
            return false;
          }
          setLine(line, target, event.clientY, anchor);
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          if (!dragging.current) return false;
          const [files] = eventFiles(event);
          if (files) return false;
          const key = event.dataTransfer?.getData(FORMAT) ?? "";
          const dragged = $getNodeByKey(key);
          if (!dragged || !isHTMLElement(event.target)) return false;
          const targetElem = blockAtPoint(editor, anchor, event, true);
          if (!targetElem) return false;
          const target = $getNearestNodeFromDOMNode(targetElem);
          if (!target) return false;
          $moveBlock(
            dragged,
            target,
            event.clientY >= targetElem.getBoundingClientRect().top,
          );
          setBlock(null);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (!(event.metaKey || event.ctrlKey) || event.altKey) {
            return false;
          }
          if (!event.shiftKey) {
            if (event.key.toLowerCase() !== "d") return false;
            const keys = $selectedDuplicationKeys();
            if (keys.length === 0) return false;
            const count = $duplicateBlocks(keys);
            if (count === 0) return false;
            event.preventDefault();
            setAnnouncement(
              `Duplicated ${count} ${count === 1 ? "block" : "blocks"}.`,
            );
            return true;
          }
          const direction: Direction | null =
            event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : null;
          if (!direction) return false;
          const selected = $selectedBlock();
          if (!selected) return false;
          event.preventDefault();
          if ($moveBy(selected, direction)) {
            setAnnouncement($movedLabel(selected));
          }
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [anchor, editor]);

  function openMenu() {
    if (!block) return;
    let nextMenu: BlockMenu | null = null;
    editor.update(() => {
      const node = $getNearestNodeFromDOMNode(block);
      if (!node) return;
      const key = node.getKey();
      const group = $selectedCanonicalBlockKeys();
      const unit = $canonicalBlockOf(node)?.getKey();
      if (group.length > 1 && unit && group.includes(unit)) {
        nextMenu = {
          key,
          count: group.length,
          canMoveUp: false,
          canMoveDown: false,
        };
        return;
      }
      /** A single-block menu acts on the grip's own block, which can sit inside a collapsible. */
      const selection = $createNodeSelection();
      selection.add(key);
      $setSelection(selection);
      nextMenu = {
        key,
        count: 1,
        canMoveUp: $moveNeighbor(node, -1) !== null,
        canMoveDown: $moveNeighbor(node, 1) !== null,
      };
    });
    if (!nextMenu) return;
    setMenu(nextMenu);
    setOpen(true);
  }

  function moveFromMenu(direction: Direction) {
    const key = menu?.key;
    if (!key) return;
    editor.update(() => {
      const node = $getNodeByKey(key);
      if (node && $moveBy(node, direction)) setAnnouncement($movedLabel(node));
    });
  }

  function deleteFromMenu() {
    let count = 0;
    editor.update(() => {
      const selection = $getSelection();
      if (!$isNodeSelection(selection)) return;
      count =
        $selectedCanonicalBlockKeys().length || selection.getNodes().length;
      selection.deleteNodes();
    });
    if (count > 0) {
      setAnnouncement(`Deleted ${count} ${count === 1 ? "block" : "blocks"}.`);
    }
  }

  function copyMarkdownFromMenu() {
    if (!menu) return;
    const keys = editor.read(() =>
      menu.count > 1 ? $selectedCanonicalBlockKeys() : [menu.key],
    );
    const markdown = markdownFragmentFromBlocks(editor, keys);
    if (!markdown) return;
    void navigator.clipboard.writeText(markdown).then(
      () => notify({ id: "note-block-copy", title: "Copied Markdown" }),
      () =>
        notify({ id: "note-block-copy", title: "Couldn't copy. Try again." }),
    );
  }

  function duplicateFromMenu() {
    if (!menu) return;
    let count = 0;
    editor.update(() => {
      const keys = menu.count > 1 ? $selectedCanonicalBlockKeys() : [menu.key];
      count = $duplicateBlocks(keys);
    });
    if (count > 0) {
      setAnnouncement(
        `Duplicated ${count} ${count === 1 ? "block" : "blocks"}.`,
      );
    }
  }

  /** Makes an Excerpt of the menu's blocks; with `target`, puts it on that Canvas, or a new one. */
  async function excerptFromMenu(target?: CanvasTarget) {
    if (!menu || !excerpt) return;
    const keys = editor.read(() =>
      menu.count > 1 ? $selectedCanonicalBlockKeys() : [menu.key],
    );
    if (keys.length === 0) return;
    const outcome = await excerptBlocks(editor, excerpt.saveId, keys, {
      flush: excerpt.flush,
      create: (input) => window.pond.query("excerpts.createText", input),
    });
    if (outcome.kind === "failed") {
      notify({
        id: "note-excerpt",
        title: outcome.title,
        description: outcome.error,
      });
      return;
    }
    setAnnouncement("Made an Excerpt.");
    if (target) {
      if (target.kind === "new") {
        saveLibraryBridge.createCanvasWithExcerpts([outcome.id]);
      } else {
        saveLibraryBridge.addExcerptsToCanvas(target.id, [outcome.id]);
      }
      return;
    }
    notify({
      id: "note-excerpt",
      title: "Made an Excerpt",
      description: "Find it under Excerpts in this Note's details.",
    });
  }

  async function extractFromMenu() {
    if (!menu || !extract) return;
    const keys = editor.read(() =>
      menu.count > 1 ? $selectedCanonicalBlockKeys() : [menu.key],
    );
    if (keys.length === 0) return;
    const outcome = await extractBlocks(editor, extract.saveId, keys, {
      flush: extract.flush,
      extract: (input) => window.pond.query("saves.extractNote", input),
    });
    if (outcome.kind === "failed") {
      notify({
        id: "note-extract",
        title: "Couldn't extract",
        description: outcome.error,
      });
      return;
    }
    if (outcome.kind === "copied") {
      await placeNewNote(outcome.id).catch(logPlacement);
      notify({
        id: "note-extract",
        title: "Copied to a new Note",
        description:
          "Pond couldn't remove the blocks from this Note, so they're in both.",
      });
      return;
    }
    const { count } = outcome;
    setAnnouncement(
      `Moved ${count} ${count === 1 ? "block" : "blocks"} to a new Note.`,
    );
    await showNewNote(outcome.id).catch(logPlacement);
    offerToMoveExcerpts(extract.saveId, outcome.id, "the new Note");
  }

  function appendFromMenu() {
    if (!menu || !extract) return;
    const keys = editor.read(() =>
      menu.count > 1 ? $selectedCanonicalBlockKeys() : [menu.key],
    );
    if (keys.length === 0) return;
    closingIntoPicker.current = true;
    setAppending(keys);
  }

  function closePicker() {
    closingIntoPicker.current = false;
    setAppending(null);
  }

  async function appendTo(target: NoteTarget) {
    const keys = appending;
    closePicker();
    if (!keys || !extract) return;
    const outcome = await appendBlocks(
      editor,
      extract.saveId,
      target.id,
      keys,
      {
        flush: extract.flush,
        append: (input) => window.pond.query("saves.appendNote", input),
      },
    );
    const open = { label: "Open", onClick: () => openSave(target.id) };
    if (outcome.kind === "failed") {
      notify({
        id: "note-append",
        title: "Couldn't move",
        description: outcome.error,
      });
      return;
    }
    if (outcome.kind === "copied") {
      notify({
        id: "note-append",
        title: `Copied to ${target.title}`,
        description:
          "Pond couldn't remove the blocks from this Note, so they're in both.",
        action: open,
      });
      return;
    }
    const { count } = outcome;
    const moved = `Moved ${count} ${count === 1 ? "block" : "blocks"} to ${target.title}`;
    setAnnouncement(`${moved}.`);
    notify({ id: "note-append", title: moved, action: open });
    offerToMoveExcerpts(extract.saveId, target.id, target.title);
  }

  function onDragStart(event: ReactDragEvent<HTMLButtonElement>) {
    const transfer = event.dataTransfer;
    if (!transfer || !block) return;
    const transform = block.style.transform;
    styleBlock(block, { transform: "translateZ(0)", opacity: "0.4" });
    transfer.setDragImage(block, 0, 0);
    window.setTimeout(() => {
      styleBlock(block, { transform });
    });
    let key = "";
    editor.read(() => {
      key = $getNearestNodeFromDOMNode(block)?.getKey() ?? "";
    });
    dragging.current = true;
    draggedKey.current = key;
    transfer.effectAllowed = "move";
    transfer.setData(FORMAT, key);
  }

  function onDragEnd() {
    dragging.current = false;
    draggedKey.current = null;
    if (block) {
      styleBlock(block, { opacity: "" });
    }
    const line = lineRef.current;
    if (line) {
      line.style.opacity = "0";
      line.style.transform = "translate(-10000px, -10000px)";
    }
  }

  return createPortal(
    <>
      <Button
        ref={handleRef}
        icon
        size="xs"
        variant="text"
        draggable
        className={styles.handle}
        aria-label="Move Block"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={openMenu}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        <IconGripDotsVertical size={12} />
      </Button>
      <Menu.Root
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
      >
        <Menu.Portal>
          <Menu.Positioner anchor={handleRef} side="bottom" align="start">
            <Menu.Popup
              finalFocus={() =>
                closingIntoPicker.current ? false : (handleRef.current ?? true)
              }
            >
              {menu && menu.count > 1 ? (
                <Menu.Group>
                  <Menu.GroupLabel>{menu.count} blocks</Menu.GroupLabel>
                  <Menu.Item onClick={duplicateFromMenu}>
                    <Menu.ItemLabel>Duplicate</Menu.ItemLabel>
                    <Menu.ItemKeyboard>
                      {platformGlyphs(DUPLICATE_SHORTCUT)}
                    </Menu.ItemKeyboard>
                  </Menu.Item>
                  <Menu.Item onClick={copyMarkdownFromMenu}>
                    <Menu.ItemLabel>Copy Markdown</Menu.ItemLabel>
                  </Menu.Item>
                  {excerpt ? (
                    <>
                      <Menu.Item onClick={() => void excerptFromMenu()}>
                        <Menu.ItemLabel>Make Excerpt</Menu.ItemLabel>
                      </Menu.Item>
                      <CanvasSubmenu
                        onPick={(target) => void excerptFromMenu(target)}
                      />
                    </>
                  ) : null}
                  {extract ? (
                    <>
                      <Menu.Item onClick={() => void extractFromMenu()}>
                        <Menu.ItemLabel>Extract to New Note</Menu.ItemLabel>
                      </Menu.Item>
                      <Menu.Item onClick={appendFromMenu}>
                        <Menu.ItemLabel>Append to Existing Note</Menu.ItemLabel>
                      </Menu.Item>
                    </>
                  ) : null}
                  <Menu.Item variant="destructive" onClick={deleteFromMenu}>
                    <Menu.ItemLabel>Delete</Menu.ItemLabel>
                  </Menu.Item>
                </Menu.Group>
              ) : (
                <>
                  <Menu.Item
                    disabled={!menu?.canMoveUp}
                    onClick={() => moveFromMenu(-1)}
                  >
                    <Menu.ItemLabel>Move Up</Menu.ItemLabel>
                    <Menu.ItemKeyboard>
                      {platformGlyphs(MOVE_UP_SHORTCUT)}
                    </Menu.ItemKeyboard>
                  </Menu.Item>
                  <Menu.Item
                    disabled={!menu?.canMoveDown}
                    onClick={() => moveFromMenu(1)}
                  >
                    <Menu.ItemLabel>Move Down</Menu.ItemLabel>
                    <Menu.ItemKeyboard>
                      {platformGlyphs(MOVE_DOWN_SHORTCUT)}
                    </Menu.ItemKeyboard>
                  </Menu.Item>
                  <Menu.Separator />
                  <Menu.Item onClick={duplicateFromMenu}>
                    <Menu.ItemLabel>Duplicate</Menu.ItemLabel>
                    <Menu.ItemKeyboard>
                      {platformGlyphs(DUPLICATE_SHORTCUT)}
                    </Menu.ItemKeyboard>
                  </Menu.Item>
                  <Menu.Item onClick={copyMarkdownFromMenu}>
                    <Menu.ItemLabel>Copy Markdown</Menu.ItemLabel>
                  </Menu.Item>
                  {excerpt ? (
                    <>
                      <Menu.Item onClick={() => void excerptFromMenu()}>
                        <Menu.ItemLabel>Make Excerpt</Menu.ItemLabel>
                      </Menu.Item>
                      <CanvasSubmenu
                        onPick={(target) => void excerptFromMenu(target)}
                      />
                    </>
                  ) : null}
                  {extract ? (
                    <>
                      <Menu.Item onClick={() => void extractFromMenu()}>
                        <Menu.ItemLabel>Extract to New Note</Menu.ItemLabel>
                      </Menu.Item>
                      <Menu.Item onClick={appendFromMenu}>
                        <Menu.ItemLabel>Append to Existing Note</Menu.ItemLabel>
                      </Menu.Item>
                    </>
                  ) : null}
                  <Menu.Separator />
                  <Menu.Item variant="destructive" onClick={deleteFromMenu}>
                    <Menu.ItemLabel>Delete</Menu.ItemLabel>
                  </Menu.Item>
                </>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {appending && extract ? (
        <NoteTargetPicker
          sourceId={extract.saveId}
          count={appending.length}
          onPick={(target) => void appendTo(target)}
          finalFocus={handleRef}
          onClose={closePicker}
        />
      ) : null}
      <div ref={lineRef} className={styles.drop} />
      <p role="status" className={styles.announcement}>
        {announcement}
      </p>
    </>,
    anchor,
  );
}
