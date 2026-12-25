import type { Folder } from "@pond/schema/db";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { findScroller } from "./use-virtual-window";
import type { RowWindow } from "./use-virtual-window";

const SNAPSHOT_MAX_AGE_MS = 500;
const WINDOW_RELEASE_GRACE_MS = 100;
const MOVE_ANIMATION_ID = "pond-folder-row-move";
const RESIZE_ANIMATION_ID = "pond-folder-row-resize";
const ENTER_ANIMATION_ID = "pond-folder-row-enter";
const EXIT_ANIMATION_ID = "pond-folder-row-exit";

interface VisibleFolderRow {
  folder: Folder;
  depth: number;
}

interface RowGeometry {
  top: number;
}

/** The top of whatever follows a branch, before and after the toggle. The branch is only ever shown above it. */
interface BranchEdge {
  after: number;
  before: number;
}

interface ExitClone {
  id: string;
  node: HTMLElement;
  opacity: number;
  top: number;
}

interface PendingToggle {
  capturedAt: number;
  endTop: number;
  listHeight: number;
  scrollTop: number;
  exitClones: Array<ExitClone>;
  expanding: boolean;
  folderId: string;
  parentTop: number;
  /** Opacity of rows still being revealed or hidden by an earlier toggle. */
  partial: Map<string, number>;
  pushDelta: number;
  pushedClones: Array<ExitClone>;
  rows: Map<string, RowGeometry>;
}

interface MotionTiming {
  duration: number;
  easing: string;
}

interface UseFolderRowMotionInput {
  collapsed: ReadonlySet<string>;
  folderRows: ReadonlyArray<Folder>;
  rootRef: RefObject<HTMLDivElement | null>;
  /** Height of one row at the current Text Size. */
  rowSlot: number;
  rowWindow: RowWindow;
  rows: ReadonlyArray<VisibleFolderRow>;
}

/** Production CSS is minified, so a token written as `150ms` can read back as `.15s`. */
function cssMilliseconds(value: string): number {
  const amount = Number.parseFloat(value);
  return value.trim().endsWith("ms") ? amount : amount * 1000;
}

function motionTiming(): MotionTiming | null {
  const style = getComputedStyle(document.documentElement);
  const duration = cssMilliseconds(
    style.getPropertyValue("--ds-duration-snap"),
  );
  const easing = style.getPropertyValue("--ds-easing-standard").trim();
  if (!Number.isFinite(duration) || duration <= 0 || easing.length === 0) {
    return null;
  }
  return { duration, easing };
}

function reducedMotion(): boolean {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}

function rowElements(root: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>(
    "[data-folder-sortable]",
  )) {
    const id = element.dataset.folderSortable;
    if (id) elements.set(id, element);
  }
  return elements;
}

function visibleBranchIds(
  rows: ReadonlyArray<VisibleFolderRow>,
  folderId: string,
): Set<string> {
  const parentIndex = rows.findIndex((row) => row.folder.id === folderId);
  if (parentIndex < 0) return new Set();
  const parentDepth = rows[parentIndex]?.depth ?? 0;
  const ids = new Set<string>();
  for (let index = parentIndex + 1; index < rows.length; index++) {
    const row = rows[index];
    if (!row || row.depth <= parentDepth) break;
    ids.add(row.folder.id);
  }
  return ids;
}

function visibleDescendantCount(
  id: string,
  folderRows: ReadonlyArray<Folder>,
  collapsed: ReadonlySet<string>,
): number {
  const children = new Map<string | null, Array<string>>();
  for (const folder of folderRows) {
    const list = children.get(folder.parentId) ?? [];
    list.push(folder.id);
    children.set(folder.parentId, list);
  }
  let count = 0;
  const seen = new Set([id]);
  const visit = (parentId: string) => {
    for (const childId of children.get(parentId) ?? []) {
      if (seen.has(childId)) continue;
      seen.add(childId);
      count++;
      if (!collapsed.has(childId)) visit(childId);
    }
  };
  visit(id);
  return count;
}

function settle(animation: Animation): void {
  animation.onfinish = () => animation.cancel();
}

function cancelRowAnimations(element: HTMLElement): void {
  for (const animation of element.getAnimations()) {
    if (animation.id.startsWith("pond-folder-row-")) animation.cancel();
  }
}

function animateMove(
  element: HTMLElement,
  delta: number,
  timing: MotionTiming,
): void {
  if (Math.abs(delta) < 0.5) return;
  const animation = element.animate(
    [{ translate: `0px ${delta}px` }, { translate: "0px 0px" }],
    {
      composite: "add",
      duration: timing.duration,
      easing: timing.easing,
    },
  );
  animation.id = MOVE_ANIMATION_ID;
  settle(animation);
}

/**
 * Resizes the list in step with its rows, so the end of the scroll moves with them.
 * @remarks The animation outlives its last frame, because the sidebar reads that frame's shrink after layout and would ease it again.
 */
function animateHeight(
  spacer: HTMLElement,
  before: number,
  after: number,
  timing: MotionTiming,
): void {
  if (Math.abs(before - after) < 0.5) return;
  const animation = spacer.animate(
    [{ height: `${before}px` }, { height: `${after}px` }],
    { duration: timing.duration, easing: timing.easing, fill: "forwards" },
  );
  animation.id = RESIZE_ANIMATION_ID;
  animation.onfinish = () => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => animation.cancel()),
    );
  };
}

/**
 * Hides the part of a row below `edge`, so it never draws over the rows sliding past it.
 * @remarks Chromium composites `clip-path` animations without the display scale for px lengths and clamps `inset()` past 100%, either of which drifts from the rows. A polygon in percentages does neither.
 */
function clipAtEdge(rowTop: number, edge: number, rowSlot: number): string {
  const bottom = `${((edge - rowTop) / rowSlot) * 100}%`;
  return `polygon(0% 0%, 100% 0%, 100% ${bottom}, 0% ${bottom})`;
}

function animateEnter(
  element: HTMLElement,
  geometry: {
    after: number;
    before: number;
    edge: BranchEdge;
    rowSlot: number;
  },
  opacity: number,
  timing: MotionTiming,
  reduce: boolean,
): void {
  const { after, before, edge, rowSlot } = geometry;
  if (!reduce) animateMove(element, before - after, timing);
  const animation = element.animate(
    reduce
      ? [{ opacity }, { opacity: 1 }]
      : [
          {
            clipPath: clipAtEdge(before, edge.before, rowSlot),
            opacity,
          },
          {
            clipPath: clipAtEdge(after, edge.after, rowSlot),
            opacity: 1,
          },
        ],
    { duration: timing.duration, easing: timing.easing },
  );
  animation.id = ENTER_ANIMATION_ID;
  settle(animation);
}

function runExit(
  clone: ExitClone,
  keyframes: Array<Keyframe>,
  timing: MotionTiming,
): void {
  const animation = clone.node.animate(keyframes, {
    duration: timing.duration,
    easing: timing.easing,
  });
  animation.id = EXIT_ANIMATION_ID;
  animation.onfinish = () => {
    clone.node.remove();
    animation.cancel();
  };
}

function animateExit(
  clone: ExitClone,
  parentDelta: number,
  edge: BranchEdge,
  rowSlot: number,
  timing: MotionTiming,
): void {
  const placed = clone.node.getBoundingClientRect().top;
  const after = clone.top + parentDelta;
  runExit(
    clone,
    [
      {
        clipPath: clipAtEdge(clone.top, edge.before, rowSlot),
        opacity: clone.opacity,
        translate: `0px ${clone.top - placed}px`,
      },
      {
        clipPath: clipAtEdge(after, edge.after, rowSlot),
        opacity: 0,
        translate: `0px ${after - placed}px`,
      },
    ],
    timing,
  );
}

function animatePushed(
  clone: ExitClone,
  delta: number,
  timing: MotionTiming,
): void {
  runExit(
    clone,
    [
      { opacity: clone.opacity, translate: "0px 0px" },
      { opacity: 0, translate: `0px ${delta}px` },
    ],
    timing,
  );
}

function prepareExitClone(
  source: HTMLElement,
  id: string,
  panel: HTMLElement,
): ExitClone {
  const rect = source.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const opacity = Number.parseFloat(getComputedStyle(source).opacity) || 0;
  /** SAFETY: Cloning an element returns a copy of that same element type. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cloneNode preserves the source element type.
  const clone = source.cloneNode(true) as HTMLElement;
  clone.dataset.folderExitClone = id;
  clone.removeAttribute("data-folder-sortable");
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("inert", "");
  clone.style.position = "absolute";
  clone.style.top = `${rect.top - panelRect.top}px`;
  clone.style.right = "0";
  clone.style.left = "0";
  clone.style.margin = "0";
  clone.style.transform = "";
  clone.style.transition = "none";
  clone.style.opacity = String(opacity);
  for (const node of clone.querySelectorAll<HTMLElement>(
    "[data-tree-id], [id], button, input, a",
  )) {
    node.removeAttribute("data-tree-id");
    node.removeAttribute("id");
    node.tabIndex = -1;
  }
  return { id, node: clone, opacity, top: rect.top };
}

function removeExitClones(clones: Array<ExitClone>): void {
  for (const clone of clones) clone.node.remove();
}

/**
 * Captures fixed-height row geometry before disclosure state changes, then FLIPs only rows the virtual window mounts.
 * The toggled branch stays in its own slots, uncovered or covered by the rows sliding past it, so rows never overlap.
 * @remarks Expansion briefly extends that window by the revealed row count, capped at the window's own size; collapse clones are inert visual snapshots, so rows leave the tree and focus immediately.
 */
export function useFolderRowMotion({
  collapsed,
  folderRows,
  rootRef,
  rowSlot,
  rowWindow,
  rows,
}: UseFolderRowMotionInput) {
  const exitLayerRef = useRef<HTMLDivElement>(null);
  /** The spacer sizing the list. Its height animates with the rows, so the last branch has an edge too. */
  const spacerRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<PendingToggle | null>(null);
  const [motionWindow, setMotionWindow] = useState<RowWindow | null>(null);
  const motionRowWindow = motionWindow
    ? {
        first: Math.min(rowWindow.first, motionWindow.first),
        last: Math.max(rowWindow.last, motionWindow.last),
      }
    : rowWindow;
  /** Memoized rows keep an early `captureToggle`, so it reads the windows from here rather than from its closure. */
  const latest = useRef({
    collapsed,
    folderRows,
    mountedWindow: motionRowWindow,
    rowSlot,
    rows,
    virtualWindow: rowWindow,
  });
  const releaseWindowTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(releaseWindowTimer.current), []);

  function captureToggle(id: string): void {
    const panel = rootRef.current;
    const layer = exitLayerRef.current;
    const spacer = spacerRef.current;
    if (!panel || !layer || !spacer) return;
    const current = latest.current;
    const parentIndex = current.rows.findIndex((row) => row.folder.id === id);
    if (parentIndex < 0) return;
    const elements = rowElements(panel);
    const parentElement = elements.get(id);
    if (!parentElement) return;

    const expanding = current.collapsed.has(id);
    const scrollTop = findScroller(panel)?.scrollTop ?? 0;
    const revealedRows = expanding
      ? visibleDescendantCount(id, current.folderRows, current.collapsed)
      : 0;
    const parentTop = parentElement.getBoundingClientRect().top;
    const parentDepth = current.rows[parentIndex]?.depth ?? 0;
    const pushedTops = new Map<string, number>();
    for (const clone of layer.querySelectorAll<HTMLElement>(
      "[data-folder-pushed]",
    )) {
      const cloneId = clone.dataset.folderExitClone;
      if (cloneId) pushedTops.set(cloneId, clone.getBoundingClientRect().top);
      clone.remove();
    }
    const geometries = new Map<string, RowGeometry>();
    for (const [index, row] of current.rows.entries()) {
      const element = elements.get(row.folder.id);
      geometries.set(row.folder.id, {
        top:
          pushedTops.get(row.folder.id) ??
          element?.getBoundingClientRect().top ??
          parentTop + (index - parentIndex) * current.rowSlot,
      });
    }

    const partial = new Map<string, number>();
    for (const clone of layer.querySelectorAll<HTMLElement>(
      "[data-folder-exit-clone]",
    )) {
      const cloneId = clone.dataset.folderExitClone;
      if (cloneId) {
        partial.set(
          cloneId,
          Number.parseFloat(getComputedStyle(clone).opacity) || 0,
        );
      }
      clone.remove();
    }
    for (const [rowId, element] of elements) {
      if (
        element
          .getAnimations()
          .some((animation) => animation.id === ENTER_ANIMATION_ID)
      ) {
        partial.set(
          rowId,
          Number.parseFloat(getComputedStyle(element).opacity) || 0,
        );
      }
    }

    const exitClones: Array<ExitClone> = [];
    if (!expanding) {
      for (let index = parentIndex + 1; index < current.rows.length; index++) {
        const row = current.rows[index];
        if (!row || row.depth <= parentDepth) break;
        const source = elements.get(row.folder.id);
        if (!source) continue;
        const clone = prepareExitClone(source, row.folder.id, panel);
        layer.append(clone.node);
        exitClones.push(clone);
      }
    }

    let pushRows = 0;
    const pushedClones: Array<ExitClone> = [];
    if (revealedRows > 0) {
      window.clearTimeout(releaseWindowTimer.current);
      const currentWindow = current.mountedWindow;
      /** Growing by every revealed row would mount a whole large branch at once, so the window grows by at most its own size, or a screenful when the list ends inside it; mounted rows pushed past it slide out as inert snapshots. */
      const { first: firstRow, last: lastRow } = current.virtualWindow;
      const screenful = Math.ceil(window.innerHeight / current.rowSlot);
      const reachesEnd = lastRow >= current.rows.length;
      pushRows = Math.min(
        revealedRows,
        Math.max(lastRow - firstRow, reachesEnd ? screenful : 0),
      );
      const last = currentWindow.last + pushRows;
      setMotionWindow({ first: currentWindow.first, last });
      if (pushRows < revealedRows && !reducedMotion()) {
        for (
          let index = parentIndex + 1;
          index < current.rows.length;
          index++
        ) {
          const row = current.rows[index];
          if (!row || index + revealedRows < last) continue;
          const source = elements.get(row.folder.id);
          if (!source) continue;
          const clone = prepareExitClone(source, row.folder.id, panel);
          clone.node.dataset.folderPushed = "";
          layer.append(clone.node);
          pushedClones.push(clone);
        }
      }
      releaseWindowTimer.current = window.setTimeout(
        () => setMotionWindow(null),
        (motionTiming()?.duration ?? 0) + WINDOW_RELEASE_GRACE_MS,
      );
    }

    const { bottom: endTop, height: listHeight } =
      spacer.getBoundingClientRect();
    cancelRowAnimations(spacer);
    for (const element of elements.values()) cancelRowAnimations(element);
    pendingRef.current = {
      capturedAt: performance.now(),
      endTop,
      exitClones,
      expanding,
      folderId: id,
      listHeight,
      parentTop,
      partial,
      pushDelta: pushRows * current.rowSlot,
      pushedClones,
      rows: geometries,
      scrollTop,
    };
  }

  useLayoutEffect(() => {
    latest.current = {
      collapsed,
      folderRows,
      mountedWindow: motionRowWindow,
      rowSlot,
      rows,
      virtualWindow: rowWindow,
    };
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    const panel = rootRef.current;
    const spacer = spacerRef.current;
    const timing = motionTiming();
    if (
      !panel ||
      !spacer ||
      !timing ||
      performance.now() - pending.capturedAt > SNAPSHOT_MAX_AGE_MS
    ) {
      removeExitClones(pending.exitClones);
      removeExitClones(pending.pushedClones);
      return;
    }

    const reduce = reducedMotion();
    const listHeight = rows.length * rowSlot;
    if (!reduce) {
      animateHeight(spacer, pending.listHeight, listHeight, timing);
      /** Layout read since the commit clamps the scroll to the shorter list, and rows measured there would jump back by that much. */
      findScroller(panel)?.scrollTo({
        top: pending.scrollTop,
        behavior: "instant",
      });
    }
    const elements = rowElements(panel);
    const entering = pending.expanding
      ? visibleBranchIds(rows, pending.folderId)
      : new Set<string>();
    const parentAfter =
      elements.get(pending.folderId)?.getBoundingClientRect().top ??
      pending.parentTop;
    const parentDelta = parentAfter - pending.parentTop;
    const endAfter = spacer.getBoundingClientRect().top + listHeight;

    /** Bottom up, so each revealed row already knows the settled row that uncovers it. */
    let edge: BranchEdge = { before: pending.endTop, after: endAfter };
    let exitEdge = edge;
    for (const row of rows.toReversed()) {
      const id = row.folder.id;
      if (id === pending.folderId) exitEdge = edge;
      const element = elements.get(id);
      const captured = pending.rows.get(id);
      const revealing = entering.has(id) || pending.partial.has(id);
      if (!element) {
        if (captured && !revealing) {
          edge = {
            before: captured.top,
            after: captured.top + pending.pushDelta,
          };
        }
        continue;
      }
      const after = element.getBoundingClientRect().top;
      const before = captured?.top ?? after - parentDelta;
      if (revealing) {
        const opacity = pending.partial.get(id) ?? 0;
        animateEnter(
          element,
          { after, before, edge, rowSlot },
          opacity,
          timing,
          reduce,
        );
        continue;
      }
      if (!captured) continue;
      if (!reduce) animateMove(element, before - after, timing);
      edge = { before, after };
    }

    for (const clone of pending.pushedClones) {
      animatePushed(clone, pending.pushDelta, timing);
    }
    if (reduce) {
      /** The rows below have already closed the gap, so a fading snapshot would draw over them. */
      removeExitClones(pending.exitClones);
      return;
    }
    for (const clone of pending.exitClones) {
      animateExit(clone, parentDelta, exitEdge, rowSlot, timing);
    }
  });

  return {
    captureToggle,
    exitLayerRef,
    rowWindow: motionRowWindow,
    spacerRef,
  };
}
