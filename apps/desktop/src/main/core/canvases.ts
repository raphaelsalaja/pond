import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import log from "electron-log/main.js";
import {
  CANVAS_ITEM_LIMIT,
  CanvasContentSchema,
  CanvasIdSchema,
  CanvasSchema,
  saveGridColumns,
} from "../../shared/canvas-contracts";
import type {
  Canvas,
  CanvasContentInput,
  CanvasItem,
  CanvasSummary,
} from "../../shared/canvas-contracts";
import {
  clampAspect,
  PLAIN_LOOK,
  SAVE_GAP,
  saveFlagsFor,
  saveSizeFor,
  stackSaves,
} from "../../shared/canvas-saves";
import type { SaveLook } from "../../shared/canvas-saves";
import { readBundleJson, writeBundleJson } from "../lib/library-config";
import { resolvePaths } from "../paths";

const GAP = SAVE_GAP;

function libraryRoot(): string {
  return resolvePaths().libraryRoot;
}

function canvasFile(root: string, id: string): string {
  return join(root, "canvases", `${CanvasIdSchema.parse(id)}.json`);
}

function summarize(canvas: Canvas): CanvasSummary {
  return {
    id: canvas.id,
    name: canvas.name,
    createdAt: canvas.createdAt,
    updatedAt: canvas.updatedAt,
    itemCount: canvas.items.length,
    saveIds: [
      ...new Set(
        canvas.items.flatMap((item) =>
          item.kind === "save" ? [item.saveId] : [],
        ),
      ),
    ],
  };
}

function write(root: string, canvas: Canvas): Canvas {
  const parsed = CanvasSchema.parse(canvas);
  writeBundleJson(canvasFile(root, parsed.id), parsed);
  return parsed;
}

function requireCanvas(id: string, root: string): Canvas {
  const canvas = readCanvas(id, root);
  if (!canvas) throw new Error("This canvas no longer exists.");
  return canvas;
}

function uniqueName(base: string, taken: ReadonlyArray<string>): string {
  const names = new Set(taken.map((name) => name.toLocaleLowerCase()));
  if (!names.has(base.toLocaleLowerCase())) return base;
  let suffix = 2;
  while (names.has(`${base} ${suffix}`.toLocaleLowerCase())) suffix += 1;
  return `${base} ${suffix}`;
}

/** New Saves land in a grid to the right of everything already on the Canvas, so nothing overlaps. */
function placeSaves(
  canvas: Canvas,
  saveIds: ReadonlyArray<string>,
  look: SaveLook,
): Array<CanvasItem> {
  const present = new Set(
    canvas.items.flatMap((item) => (item.kind === "save" ? [item.saveId] : [])),
  );
  const incoming = [...new Set(saveIds)]
    .filter((id) => !present.has(id))
    .slice(0, Math.max(0, CANVAS_ITEM_LIMIT - canvas.items.length));
  const columns = saveGridColumns(incoming.length);
  const left = canvas.items.length
    ? Math.max(...canvas.items.map((item) => item.x + item.width)) + GAP
    : 0;
  const top = canvas.items.length
    ? Math.min(...canvas.items.map((item) => item.y))
    : 0;
  const placed = incoming.map((saveId) => ({
    saveId,
    size: saveSizeFor(saveId, look),
  }));
  const { offsets } = stackSaves(
    placed.map(({ size }) => size),
    columns,
  );
  return placed.map(({ saveId, size }, index) => ({
    kind: "save",
    id: randomUUID(),
    saveId,
    x: left + (offsets[index]?.x ?? 0),
    y: top + (offsets[index]?.y ?? 0),
    ...size,
    ...saveFlagsFor(look),
  }));
}

/** The image a Save shows, as the Library stores it. */
export interface SaveImage {
  width: number | null;
  height: number | null;
  rotate: number;
}

/** Width over height of a Save's image as it shows, or null when its size isn't known. */
export function imageAspect(image: SaveImage): number | null {
  const { width, height } = image;
  if (!width || !height || width <= 0 || height <= 0) return null;
  const turned = Math.abs(image.rotate) % 180 === 90;
  return clampAspect(turned ? height / width : width / height);
}

const EXCERPT_WIDTH = 280;
const EXCERPT_HEIGHT = 200;

/** Excerpt cards to the right of everything on the board, one each, skipping any already there. */
function placeExcerpts(
  canvas: Canvas,
  excerptIds: ReadonlyArray<string>,
): Array<CanvasItem> {
  const present = new Set(
    canvas.items.flatMap((item) =>
      item.kind === "excerpt" ? [item.excerptId] : [],
    ),
  );
  const incoming = [...new Set(excerptIds)]
    .filter((id) => !present.has(id))
    .slice(0, Math.max(0, CANVAS_ITEM_LIMIT - canvas.items.length));
  const columns = saveGridColumns(incoming.length);
  const left = canvas.items.length
    ? Math.max(...canvas.items.map((item) => item.x + item.width)) + GAP
    : 0;
  const top = canvas.items.length
    ? Math.min(...canvas.items.map((item) => item.y))
    : 0;
  return incoming.map((excerptId, index) => ({
    kind: "excerpt",
    id: randomUUID(),
    excerptId,
    x: left + (index % columns) * (EXCERPT_WIDTH + GAP),
    y: top + Math.floor(index / columns) * (EXCERPT_HEIGHT + GAP),
    width: EXCERPT_WIDTH,
    height: EXCERPT_HEIGHT,
  }));
}

export function readCanvas(id: string, root = libraryRoot()): Canvas | null {
  const file = canvasFile(root, id);
  const stored = readBundleJson(file);
  if (!stored) {
    if (existsSync(file)) throw new Error("This canvas could not be read.");
    return null;
  }
  return CanvasSchema.parse(stored.data);
}

export function listCanvases(root = libraryRoot()): Array<CanvasSummary> {
  const directory = join(root, "canvases");
  if (!existsSync(directory)) {
    return [];
  }
  const summaries: Array<CanvasSummary> = [];
  for (const name of readdirSync(directory)) {
    const id = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
    if (!CanvasIdSchema.safeParse(id).success) continue;
    try {
      const canvas = readCanvas(id, root);
      if (canvas) summaries.push(summarize(canvas));
    } catch (error) {
      log.warn("[pond canvases] skipped unreadable canvas", name, error);
    }
  }
  return summaries.sort(
    (left, right) =>
      left.createdAt - right.createdAt || left.name.localeCompare(right.name),
  );
}

export function createCanvas(
  input: { name?: string; saveIds?: ReadonlyArray<string>; grid?: boolean },
  root = libraryRoot(),
  now = Date.now(),
  look: SaveLook = PLAIN_LOOK,
): Canvas {
  const name = uniqueName(
    input.name?.trim() || "Untitled",
    listCanvases(root).map((canvas) => canvas.name),
  );
  const empty: Canvas = {
    id: randomUUID(),
    name,
    createdAt: now,
    updatedAt: now,
    grid: input.grid ?? true,
    viewport: { x: 0, y: 0, zoom: 1 },
    items: [],
    connectors: [],
  };
  return write(root, {
    ...empty,
    items: placeSaves(empty, input.saveIds ?? [], look),
  });
}

export function renameCanvas(
  id: string,
  name: string,
  root = libraryRoot(),
  now = Date.now(),
): void {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Give the canvas a name.");
  write(root, { ...requireCanvas(id, root), name: trimmed, updatedAt: now });
}

export function updateCanvas(
  id: string,
  content: CanvasContentInput,
  root = libraryRoot(),
  now = Date.now(),
): number {
  const parsed = CanvasContentSchema.parse(content);
  write(root, { ...requireCanvas(id, root), ...parsed, updatedAt: now });
  return now;
}

export function addSavesToCanvas(
  id: string,
  saveIds: ReadonlyArray<string>,
  root = libraryRoot(),
  now = Date.now(),
  look: SaveLook = PLAIN_LOOK,
): Canvas {
  const canvas = requireCanvas(id, root);
  const added = placeSaves(canvas, saveIds, look);
  if (!added.length) return canvas;
  return write(root, {
    ...canvas,
    items: [...canvas.items, ...added],
    updatedAt: now,
  });
}

export function addExcerptsToCanvas(
  id: string,
  excerptIds: ReadonlyArray<string>,
  root = libraryRoot(),
  now = Date.now(),
): Canvas {
  const canvas = requireCanvas(id, root);
  const added = placeExcerpts(canvas, excerptIds);
  if (!added.length) return canvas;
  return write(root, {
    ...canvas,
    items: [...canvas.items, ...added],
    updatedAt: now,
  });
}

export function deleteCanvas(id: string, root = libraryRoot()): void {
  rmSync(canvasFile(root, id), { force: true });
}
