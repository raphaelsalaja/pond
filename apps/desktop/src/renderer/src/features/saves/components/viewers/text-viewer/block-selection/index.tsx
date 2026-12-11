import { AriaLiveRegionExtension } from "@lexical/a11y";
import { $getExtensionOutput } from "@lexical/extension";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { calculateZoomLevel, mergeRegister } from "@lexical/utils";
import { isElement } from "@pond/ui/dom";
import {
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  $setSelection,
  COMMAND_PRIORITY_LOW,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
} from "lexical";
import type { LexicalEditor } from "lexical";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { SelectionMarquee } from "@/shared/components/selection-marquee";
import { findScrollParent } from "@/shared/lib/dom";
import { edgeScrollStep } from "@/shared/lib/edge-scroll";
import { $isCollapsibleContainerNode } from "../collapsible";
import {
  $canonicalBlockKeys,
  $selectCanonicalBlockKeys,
  $selectedCanonicalBlockKeys,
} from "./blocks";
import { expandCanonicalBlockSelection } from "./expansion";
import type { CanonicalBlockRange } from "./expansion";
import {
  clipRectangle,
  normalizeRectangle,
  rectanglesIntersect,
  sameStrings,
} from "./geometry";
import type { Rectangle } from "./geometry";
import styles from "./styles.module.css";

interface HaloFrame {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ActiveCanonicalRange extends CanonicalBlockRange {
  keys: Array<string>;
}

function sameFrames(a: ReadonlyArray<HaloFrame>, b: ReadonlyArray<HaloFrame>) {
  return (
    a.length === b.length &&
    a.every((frame, index) => {
      const next = b[index];
      return (
        next &&
        frame.key === next.key &&
        frame.left === next.left &&
        frame.top === next.top &&
        frame.width === next.width &&
        frame.height === next.height
      );
    })
  );
}

function intersectingBlockKeys(
  editor: LexicalEditor,
  area: Rectangle,
): Array<string> {
  const keys = editor.getEditorState().read(() => $canonicalBlockKeys());
  const hits: Array<string> = [];
  for (const key of keys) {
    const element = editor.getElementByKey(key);
    if (!element) continue;
    const rect = element.getBoundingClientRect();
    if (
      rectanglesIntersect(area, {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      })
    ) {
      hits.push(key);
    }
  }
  return hits;
}

export function BlockSelectionPlugin({ anchor }: { anchor: HTMLElement }) {
  const [editor] = useLexicalComposerContext();
  const [settledKeys, setSettledKeys] = useState<Array<string>>([]);
  const [previewKeys, setPreviewKeys] = useState<Array<string> | null>(null);
  const [marquee, setMarquee] = useState<Rectangle | null>(null);
  const [frames, setFrames] = useState<Array<HaloFrame>>([]);
  const cancelRef = useRef<(() => void) | null>(null);
  const activeRangeRef = useRef<ActiveCanonicalRange | null>(null);
  const visibleKeys = previewKeys ?? settledKeys;

  useEffect(() => {
    let active = true;
    const apply = (next: Array<string>) => {
      const activeRange = activeRangeRef.current;
      if (activeRange && !sameStrings(activeRange.keys, next)) {
        activeRangeRef.current = null;
      }
      if (active) {
        setSettledKeys((previous) =>
          sameStrings(previous, next) ? previous : next,
        );
      }
    };
    const sync = () => {
      editor.getEditorState().read(() => {
        apply($selectedCanonicalBlockKeys());
      });
    };
    sync();
    const unregister = editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        apply($selectedCanonicalBlockKeys());
      });
    });
    return () => {
      active = false;
      unregister();
    };
  }, [editor]);

  const syncFrames = useCallback(() => {
    const zoom = calculateZoomLevel(anchor);
    const anchorRect = anchor.getBoundingClientRect();
    const rootRect = editor.getRootElement()?.getBoundingClientRect();
    const next: Array<HaloFrame> = [];
    for (const key of visibleKeys) {
      const element = editor.getElementByKey(key);
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      next.push({
        key,
        left: ((rootRect?.left ?? rect.left) - anchorRect.left) / zoom,
        top: (rect.top - anchorRect.top) / zoom,
        width: (rootRect?.width ?? rect.width) / zoom,
        height: rect.height / zoom,
      });
    }
    setFrames((previous) => (sameFrames(previous, next) ? previous : next));
  }, [anchor, editor, visibleKeys]);

  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Halo frames are DOM measurements and must be committed before paint.
    syncFrames();
  }, [syncFrames]);

  useEffect(() => {
    const observer = new ResizeObserver(() => syncFrames());
    observer.observe(anchor);
    const root = editor.getRootElement();
    if (root) observer.observe(root);
    for (const key of visibleKeys) {
      const element = editor.getElementByKey(key);
      if (element) observer.observe(element);
    }
    const unregister = editor.registerUpdateListener(() => syncFrames());
    window.addEventListener("resize", syncFrames);
    return () => {
      observer.disconnect();
      unregister();
      window.removeEventListener("resize", syncFrames);
    };
  }, [anchor, editor, syncFrames, visibleKeys]);

  useEffect(() => {
    function announce(message: string) {
      $getExtensionOutput(AriaLiveRegionExtension).announce(message);
    }

    function expandSelection(event: KeyboardEvent, direction: -1 | 1) {
      if (!event.shiftKey) return false;
      const selected = $selectedCanonicalBlockKeys();
      if (selected.length === 0) return false;
      event.preventDefault();
      if (event.metaKey || event.ctrlKey || event.altKey) return true;

      const next = expandCanonicalBlockSelection(
        $canonicalBlockKeys(),
        selected,
        direction,
        activeRangeRef.current,
      );
      activeRangeRef.current = next.range
        ? { ...next.range, keys: next.keys }
        : null;
      if (next.changed) {
        $selectCanonicalBlockKeys(next.keys);
        announce(
          `Selected ${next.keys.length} ${
            next.keys.length === 1 ? "block" : "blocks"
          }.`,
        );
      } else if (next.reason === "boundary") {
        announce(
          direction === -1
            ? "No block above the selection."
            : "No block below the selection.",
        );
      } else if (next.reason === "non-contiguous") {
        announce("Non-contiguous blocks can't be expanded.");
      }
      return true;
    }

    function enterEditing(event: KeyboardEvent | null) {
      const keys = $selectedCanonicalBlockKeys();
      const firstKey = keys.at(0);
      if (!firstKey) return false;
      event?.preventDefault();
      const activeRange = activeRangeRef.current;
      const activeKey =
        activeRange && sameStrings(activeRange.keys, keys)
          ? activeRange.focusKey
          : firstKey;
      const node = $getNodeByKey(activeKey);
      if (!node) return true;
      const title =
        $isCollapsibleContainerNode(node) && !node.getOpen()
          ? node.getFirstChild()
          : null;
      (title ?? node).selectEnd();
      activeRangeRef.current = null;
      return true;
    }

    return mergeRegister(
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) {
            return false;
          }
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
            return false;
          }
          if ($selectedCanonicalBlockKeys().length <= 1) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ARROW_UP_COMMAND,
        (event) => expandSelection(event, -1),
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        (event) => expandSelection(event, 1),
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        enterEditing,
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          const selection = $getSelection();
          if (!$isNodeSelection(selection)) return false;
          event.preventDefault();
          activeRangeRef.current = null;
          $setSelection(null);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [editor]);

  useEffect(() => {
    const scroller =
      findScrollParent(anchor, { fallbackToDocument: false }) ??
      anchor.parentElement;
    const content = editor.getRootElement();
    if (!scroller || !content) return;

    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || !isElement(event.target)) return;
      const target = event.target;
      if (!scroller.contains(target)) return;
      const body = content.parentElement;
      const validTarget =
        target === scroller || target === anchor || target === body;
      if (!validTarget) return;

      cancelRef.current?.();
      const additive = event.metaKey || event.ctrlKey || event.shiftKey;
      const baseKeys = additive
        ? editor.getEditorState().read(() => $selectedCanonicalBlockKeys())
        : [];
      let selectedKeys = baseKeys;
      const contentBounds = content.getBoundingClientRect();
      const start = {
        x: event.clientX - contentBounds.left,
        y: event.clientY - contentBounds.top,
      };
      let pointer = { x: event.clientX, y: event.clientY };
      let dragging = false;
      let stopped = false;
      let frame = 0;
      let lastFrame = performance.now();
      const pointerId = event.pointerId;

      const update = () => {
        if (stopped) return;
        const rect = content.getBoundingClientRect();
        const end = { x: pointer.x - rect.left, y: pointer.y - rect.top };
        dragging ||= Math.hypot(end.x - start.x, end.y - start.y) >= 4;
        if (!dragging) return;
        const area = normalizeRectangle(start, end);
        const clientArea = {
          left: area.left + rect.left,
          top: area.top + rect.top,
          width: area.width,
          height: area.height,
        };
        const hits = intersectingBlockKeys(editor, clientArea);
        if (additive) {
          const merged = [...baseKeys];
          for (const key of hits) {
            if (!merged.includes(key)) merged.push(key);
          }
          selectedKeys = merged;
        } else {
          selectedKeys = hits;
        }
        setPreviewKeys((previous) =>
          previous && sameStrings(previous, selectedKeys)
            ? previous
            : [...selectedKeys],
        );
        const viewport = scroller.getBoundingClientRect();
        const clipped = clipRectangle(clientArea, viewport);
        setMarquee(
          clipped.width > 0 || clipped.height > 0
            ? clipped
            : { ...clipped, width: 0, height: 0 },
        );
      };

      const tick = (now: number) => {
        if (stopped) return;
        const elapsedMs = now - lastFrame;
        lastFrame = now;
        if (dragging) {
          const scrollBy = edgeScrollStep({
            pointerY: pointer.y,
            viewport: scroller.getBoundingClientRect(),
            elapsedMs,
          });
          if (scrollBy) {
            scroller.scrollBy({ top: scrollBy, behavior: "instant" });
            update();
          }
        }
        frame = requestAnimationFrame(tick);
      };

      function finish(cancelled: boolean) {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(frame);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("blur", cancel);
        window.removeEventListener("keydown", keydown, true);
        cancelRef.current = null;
        setMarquee(null);
        setPreviewKeys(null);
        if (cancelled) return;
        if (dragging) {
          const keys = [...selectedKeys];
          editor.update(() => {
            $selectCanonicalBlockKeys(keys);
          });
          if (keys.length > 0) {
            editor.getRootElement()?.focus({ preventScroll: true });
          }
        } else if (!additive) {
          editor.update(() => {
            $setSelection(null);
          });
        }
      }

      function move(next: globalThis.PointerEvent) {
        if (next.pointerId !== pointerId) return;
        pointer = { x: next.clientX, y: next.clientY };
        if (dragging) next.preventDefault();
        update();
      }

      function up(next: globalThis.PointerEvent) {
        if (next.pointerId === pointerId) finish(false);
      }

      function cancel() {
        finish(true);
      }

      function keydown(next: KeyboardEvent) {
        if (next.key !== "Escape") return;
        next.preventDefault();
        next.stopImmediatePropagation();
        cancel();
      }

      cancelRef.current = cancel;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("blur", cancel);
      window.addEventListener("keydown", keydown, true);
      frame = requestAnimationFrame(tick);
      event.preventDefault();
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      cancelRef.current?.();
    };
  }, [anchor, editor]);

  return (
    <>
      {createPortal(
        <>
          {frames.map((frame) => (
            <div
              key={frame.key}
              aria-hidden="true"
              data-note-block-halo=""
              className={styles.halo}
              style={{
                transform: `translate(${frame.left}px, ${frame.top}px)`,
                width: frame.width,
                height: frame.height,
              }}
            />
          ))}
        </>,
        anchor,
      )}
      {marquee
        ? createPortal(
            <SelectionMarquee rectangle={marquee} zIndex={20} />,
            document.body,
          )
        : null}
    </>
  );
}
