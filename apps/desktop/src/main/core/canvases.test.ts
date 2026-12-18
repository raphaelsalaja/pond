import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  addExcerptsToCanvas,
  addSavesToCanvas,
  createCanvas,
  deleteCanvas,
  imageAspect,
  listCanvases,
  readCanvas,
  renameCanvas,
  updateCanvas,
} from "./canvases";

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function library(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pond-canvases-"));
  roots.push(root);
  return root;
}

it("stores each Canvas as a plain file in the Library and lists them in creation order", async () => {
  const root = await library();
  const first = createCanvas({ name: "App idea" }, root, 1);
  const second = createCanvas({}, root, 2);
  const third = createCanvas({}, root, 3);

  expect(listCanvases(root).map((canvas) => canvas.name)).toEqual([
    "App idea",
    "Untitled",
    "Untitled 2",
  ]);
  const stored = JSON.parse(
    await readFile(join(root, "canvases", `${first.id}.json`), "utf8"),
  );
  expect(stored.data).toMatchObject({ id: first.id, name: "App idea" });
  expect(readCanvas(second.id, root)?.name).toBe("Untitled");
  expect(third.items).toEqual([]);
});

it("places added Saves to the right of existing content and skips Saves already on the Canvas", async () => {
  const root = await library();
  const canvas = createCanvas({ saveIds: ["a", "b"] }, root, 1);
  expect(canvas.items.map((item) => item.kind)).toEqual(["save", "save"]);

  const right = Math.max(...canvas.items.map((item) => item.x + item.width));
  const next = addSavesToCanvas(canvas.id, ["b", "c"], root, 2);
  const added = next.items.filter(
    (item) => item.kind === "save" && item.saveId === "c",
  );
  expect(next.items).toHaveLength(3);
  expect(added[0]?.x).toBeGreaterThan(right);
  expect(listCanvases(root)[0]?.saveIds).toEqual(["a", "b", "c"]);
});

it("places Saves with the Canvas defaults: shaped like their images, captions hidden, proportions locked", async () => {
  const root = await library();
  const look = {
    hideDetails: true,
    lockAspect: true,
    aspects: new Map([["wide", 2]]),
  };
  const canvas = createCanvas({ saveIds: ["wide", "unknown"] }, root, 1, look);
  expect(canvas.items).toMatchObject([
    {
      saveId: "wide",
      width: 240,
      height: 120,
      hideDetails: true,
      lockAspect: true,
    },
    {
      saveId: "unknown",
      width: 240,
      height: 158,
      hideDetails: true,
      lockAspect: true,
    },
  ]);

  const next = addSavesToCanvas(canvas.id, ["more"], root, 2);
  expect(next.items.at(-1)).toMatchObject({ width: 240, height: 216 });
  expect(next.items.at(-1)).not.toHaveProperty("lockAspect");
});

it("reads an image's shape from its stored size, turned with it, and only once it is known", () => {
  expect(imageAspect({ width: 1600, height: 900, rotate: 0 })).toBeCloseTo(
    16 / 9,
  );
  expect(imageAspect({ width: 1600, height: 900, rotate: 90 })).toBeCloseTo(
    9 / 16,
  );
  expect(imageAspect({ width: 4000, height: 500, rotate: 0 })).toBe(2.5);
  expect(imageAspect({ width: null, height: 900, rotate: 0 })).toBeNull();
  expect(imageAspect({ width: 0, height: 0, rotate: 0 })).toBeNull();
});

it("places Excerpt cards to the right of existing content, once each, and reads them back", async () => {
  const root = await library();
  const canvas = createCanvas({ saveIds: ["a"] }, root, 1);
  const right = Math.max(...canvas.items.map((item) => item.x + item.width));
  const first = "01JD0000000000000000000000";
  const second = "01JD0000000000000000000001";

  addExcerptsToCanvas(canvas.id, [first], root, 2);
  const next = addExcerptsToCanvas(canvas.id, [first, second], root, 3);

  const excerpts = next.items.filter((item) => item.kind === "excerpt");
  expect(excerpts.map((item) => item.excerptId)).toEqual([first, second]);
  expect(excerpts[0]?.x).toBeGreaterThan(right);
  expect(readCanvas(canvas.id, root)?.items).toHaveLength(3);
  expect(addExcerptsToCanvas(canvas.id, [second], root, 4).updatedAt).toBe(3);
});

it("lays a large set of Saves out in a roughly square grid", async () => {
  const root = await library();
  const ids = Array.from({ length: 100 }, (_, index) => `save-${index}`);
  const canvas = createCanvas({ name: "Inspiration", saveIds: ids }, root, 1);

  const columns = new Set(canvas.items.map((item) => item.x));
  const rows = new Set(canvas.items.map((item) => item.y));
  expect(canvas.name).toBe("Inspiration");
  expect(columns.size).toBe(10);
  expect(rows.size).toBe(10);
});

it("stops adding Saves once the Canvas is full instead of writing an unreadable file", async () => {
  const root = await library();
  const ids = Array.from({ length: 5003 }, (_, index) => `save-${index}`);
  const canvas = createCanvas({ saveIds: ids.slice(0, 4999) }, root, 1);

  const full = addSavesToCanvas(canvas.id, ids, root, 2);
  expect(full.items).toHaveLength(5000);
  expect(readCanvas(canvas.id, root)?.items).toHaveLength(5000);
  expect(addSavesToCanvas(canvas.id, ["another"], root, 3).updatedAt).toBe(2);
});

it("keeps the stored name when content is updated and rejects connectors to missing items", async () => {
  const root = await library();
  const canvas = createCanvas({ name: "Typography" }, root, 1);
  renameCanvas(canvas.id, "  Type study  ", root, 2);
  const note = {
    kind: "note" as const,
    id: "note-1",
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    text: "Why this font",
    color: "yellow" as const,
  };
  updateCanvas(
    canvas.id,
    { viewport: { x: 10, y: 20, zoom: 1.5 }, items: [note], connectors: [] },
    root,
    3,
  );
  expect(readCanvas(canvas.id, root)).toMatchObject({
    name: "Type study",
    updatedAt: 3,
    viewport: { x: 10, y: 20, zoom: 1.5 },
    items: [note],
  });

  expect(() =>
    updateCanvas(
      canvas.id,
      {
        viewport: { x: 0, y: 0, zoom: 1 },
        items: [note],
        connectors: [
          {
            id: "line",
            from: "note-1",
            to: "gone",
            fromSide: "right",
            toSide: "left",
          },
        ],
      },
      root,
    ),
  ).toThrow();
  expect(readCanvas(canvas.id, root)?.items).toEqual([note]);
});

const blankNote = (id: string) => ({
  kind: "note",
  id,
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  text: "",
  color: "yellow",
});

it("starts a Canvas with the background grid it is given and keeps a change to it", async () => {
  const root = await library();
  const plain = createCanvas({ grid: false }, root, 1);
  expect(readCanvas(plain.id, root)?.grid).toBe(false);

  const dotted = createCanvas({}, root, 2);
  expect(dotted.grid).toBe(true);
  updateCanvas(dotted.id, { ...dotted, grid: false }, root, 3);
  expect(readCanvas(dotted.id, root)?.grid).toBe(false);
});

it("shows the grid on a Canvas stored before it could be hidden", async () => {
  const root = await library();
  const canvas = createCanvas({ grid: false }, root, 1);
  const { grid: _grid, ...older } = canvas;
  await writeFile(
    join(root, "canvases", `${canvas.id}.json`),
    JSON.stringify({ schemaVersion: 1, updatedAt: 1, data: older }),
  );
  expect(readCanvas(canvas.id, root)?.grid).toBe(true);
});

it("reads connectors saved before they had a style", async () => {
  const root = await library();
  const canvas = createCanvas({}, root, 1);
  await writeFile(
    join(root, "canvases", `${canvas.id}.json`),
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: 1,
      data: {
        ...canvas,
        items: [blankNote("a"), blankNote("b")],
        connectors: [
          { id: "line", from: "a", to: "b", fromSide: "right", toSide: "left" },
        ],
      },
    }),
  );
  expect(readCanvas(canvas.id, root)?.connectors).toEqual([
    {
      id: "line",
      from: "a",
      to: "b",
      fromSide: "right",
      toSide: "left",
      line: "curved",
      startArrow: false,
      endArrow: true,
      dashed: false,
      color: "gray",
      label: "",
    },
  ]);
});

it("refuses IDs that could escape the canvases folder and reports damaged files", async () => {
  const root = await library();
  expect(() => readCanvas("../metadata", root)).toThrow();

  const canvas = createCanvas({}, root, 1);
  await writeFile(join(root, "canvases", `${canvas.id}.json`), "{not json");
  expect(() => readCanvas(canvas.id, root)).toThrow(
    "This canvas could not be read.",
  );
  expect(listCanvases(root)).toEqual([]);

  deleteCanvas(canvas.id, root);
  expect(readCanvas(canvas.id, root)).toBeNull();
  expect(() => renameCanvas(canvas.id, "Gone", root)).toThrow(
    "This canvas no longer exists.",
  );
});
