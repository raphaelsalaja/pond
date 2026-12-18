import { CanvasContentSchema } from "@shared/canvas-contracts";
import type { CanvasItem } from "@shared/canvas-contracts";
import type { NodeChange } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import {
  alignFrames,
  branchOf,
  CONNECTOR_STYLE,
  capsOf,
  clipOf,
  clipText,
  contentOf,
  createHistory,
  distributeFrames,
  drawingFrom,
  duplicateOf,
  figureAt,
  GRID,
  groupChanges,
  isLocked,
  noteAt,
  pasteOf,
  placeExcerpts,
  originalFrame,
  placeSaves,
  placeSavesBeside,
  reorder,
  resizeTable,
  sectionContents,
  snapshotOf,
  textAt,
  tidyFrames,
  toEdge,
  toItem,
  toNode,
  withBox,
  withCap,
  withGroup,
  withLock,
  withPromotedNotes,
} from "./document";
import type {
  Bounds,
  CanvasNode,
  CanvasSnapshot,
  ConnectorEdge,
} from "./document";

const items: Array<CanvasItem> = [
  {
    kind: "save",
    id: "card",
    x: 0,
    y: 0,
    width: 240,
    height: 220,
    saveId: "save-1",
  },
  {
    kind: "note",
    id: "note",
    x: 320,
    y: 10,
    width: 200,
    height: 200,
    text: "Why this font",
    color: "yellow",
  },
  {
    kind: "figure",
    id: "step",
    x: 600,
    y: 0,
    width: 192,
    height: 120,
    outline: "diamond",
    text: "Ship it",
    color: "blue",
  },
];

function itemAt(index: number): CanvasItem {
  const item = items[index];
  if (!item) throw new Error(`No item at ${index}`);
  return item;
}

function idsOf(entries: Array<{ id: string }>) {
  return entries.map(({ id }) => id);
}

function selectionsOf(changes: Array<NodeChange<CanvasNode>>) {
  return changes.flatMap((change) =>
    change.type === "select" ? [[change.id, change.selected]] : [],
  );
}

describe("canvas document", () => {
  it("round-trips items and styled connectors through board nodes", () => {
    const nodes = items.map(toNode);
    const connector = {
      ...CONNECTOR_STYLE,
      id: "link",
      from: "card",
      to: "step",
      fromSide: "right",
      toSide: "left",
      line: "elbow",
      startArrow: true,
      dashed: true,
      color: "red",
      label: "Next",
    } satisfies CanvasSnapshot["connectors"][number];
    const edges = [toEdge(connector)];
    const content = contentOf(
      nodes,
      edges,
      { x: 12.345, y: -4, zoom: 1.5 },
      true,
    );
    expect(CanvasContentSchema.parse(content)).toEqual({
      grid: true,
      viewport: { x: 12.35, y: -4, zoom: 1.5 },
      items,
      connectors: [connector],
    });
  });

  it("fills in the default style for connectors stored before styles existed", () => {
    const parsed = CanvasContentSchema.parse({
      viewport: { x: 0, y: 0, zoom: 1 },
      items,
      connectors: [
        {
          id: "link",
          from: "card",
          to: "note",
          fromSide: "right",
          toSide: "left",
        },
      ],
    });
    expect(parsed.connectors[0]).toMatchObject(CONNECTOR_STYLE);
  });

  it("drops connectors whose ends were removed", () => {
    const nodes = items.slice(0, 1).map(toNode);
    const edges: Array<ConnectorEdge> = [
      { id: "link", source: "card", target: "note" },
    ];
    expect(snapshotOf(nodes, edges).connectors).toEqual([]);
  });

  it("centres a batch of Saves on the drop point in rows of four", () => {
    const placed = placeSaves(["a", "b", "c", "d", "e"], { x: 0, y: 0 });
    expect(placed.map((item) => [item.x, item.y])).toEqual([
      [-552, -240],
      [-264, -240],
      [24, -240],
      [312, -240],
      [-552, 24],
    ]);
  });

  it("shapes each Save like its image and stacks each under the shortest column", () => {
    const look = {
      hideDetails: true,
      lockAspect: true,
      aspects: new Map([
        ["wide", 1.5],
        ["tall", 0.5],
        ["square", 1],
      ]),
    };
    const ids = ["wide", "tall", "square", "plain", "next"];
    const placed = placeSaves(ids, { x: 0, y: 0 }, look);
    expect(placed.map((item) => [item.width, item.height])).toEqual([
      [240, 160],
      [240, 480],
      [240, 240],
      [240, 158],
      [240, 158],
    ]);
    for (const item of placed) {
      expect(item).toMatchObject({ hideDetails: true, lockAspect: true });
    }
    const [, , , plain, next] = placed;
    expect(next?.x).toBe(plain?.x);
    expect(next?.y).toBe((plain?.y ?? 0) + 158 + 48);
  });

  it("keeps the caption under a shaped Save while details show", () => {
    const look = {
      hideDetails: false,
      lockAspect: false,
      aspects: new Map([["wide", 2]]),
    };
    const [card] = placeSaves(["wide"], { x: 0, y: 0 }, look);
    expect(card).toMatchObject({ width: 240, height: 120 + 58 });
    expect(card).not.toHaveProperty("hideDetails");
    expect(card).not.toHaveProperty("lockAspect");
  });

  it("puts a Save back at its image's shape, as cropped, under the same caption", () => {
    const box = { x: 10, y: 20, width: 300, height: 400 };
    expect(originalFrame(box, 1.5, undefined, 40)).toEqual({
      ...box,
      height: 200 + 40,
    });
    const halfWide = { x: 0, y: 0, width: 0.5, height: 1 };
    expect(originalFrame(box, 1.5, halfWide, 0)).toEqual({
      ...box,
      height: 400,
    });
  });

  it("places a folder's Saves to the right of existing work without covering it", () => {
    const frames = [
      { x: 0, y: 48, width: 240, height: 216 },
      { x: 480, y: -96, width: 192, height: 192 },
    ];
    const ids = Array.from({ length: 25 }, (_, index) => `save-${index}`);
    const placed = placeSavesBeside(ids, frames, { x: 0, y: 0 });

    expect(Math.min(...placed.map((item) => item.x))).toBeGreaterThan(672);
    expect(Math.min(...placed.map((item) => item.y))).toBe(-96);
    expect(new Set(placed.map((item) => item.x)).size).toBe(5);
  });

  it("centres a folder's Saves on the view when the board is empty", () => {
    const beside = placeSavesBeside(["a", "b"], [], { x: 0, y: 0 });
    const centred = placeSaves(["a", "b"], { x: 0, y: 0 });
    expect(beside.map((item) => [item.x, item.y])).toEqual(
      centred.map((item) => [item.x, item.y]),
    );
  });

  it("drops new items on the grid", () => {
    const note = noteAt({ x: 13, y: 50 }, "yellow");
    const text = textAt({ x: 37, y: 61 });
    const figure = figureAt({ x: 101, y: -7 }, "ellipse", "green");
    expect(figure).toMatchObject({
      kind: "figure",
      outline: "ellipse",
      text: "",
    });
    for (const value of [note.x, note.y, text.x, text.y, figure.x, figure.y]) {
      expect(Math.abs(value % GRID)).toBe(0);
    }
  });

  it("stores stroke points relative to the drawing frame", () => {
    const drawing = drawingFrom(
      [
        [100, 200, 0.5],
        [140, 260, 0.5],
      ],
      "blue",
      4,
    );
    expect(drawing).toMatchObject({
      kind: "drawing",
      x: 96,
      y: 196,
      width: 48,
      height: 68,
      points: [
        [4, 4, 0.5],
        [44, 64, 0.5],
      ],
    });
    expect(drawingFrom([], "blue", 4)).toBeNull();
  });

  it("rescales stroke points when a drawing is resized", () => {
    const drawing = drawingFrom(
      [
        [100, 200, 0.5],
        [140, 260, 0.5],
      ],
      "blue",
      4,
    );
    if (!drawing) throw new Error("expected a drawing");
    const resized = withBox(toNode(drawing), {
      x: 0,
      y: 0,
      width: 96,
      height: 34,
    });
    expect(resized).toMatchObject({ position: { x: 0, y: 0 }, width: 96 });
    expect(resized.type === "drawing" && resized.data.points).toEqual([
      [8, 2, 0.5],
      [88, 32, 0.5],
    ]);
  });

  it("duplicates everything but Saves, with the connectors between copies", () => {
    const text: CanvasItem = {
      kind: "text",
      id: "label",
      x: 0,
      y: 300,
      width: 260,
      height: 56,
      text: "Type",
    };
    const snapshot = {
      items: [...items, text],
      connectors: [
        {
          ...CONNECTOR_STYLE,
          id: "inner",
          from: "note",
          to: "label",
          fromSide: "bottom",
          toSide: "top",
          dashed: true,
          label: "Reads as",
        },
        {
          ...CONNECTOR_STYLE,
          id: "outer",
          from: "card",
          to: "note",
          fromSide: "right",
          toSide: "left",
        },
      ] satisfies CanvasSnapshot["connectors"],
    };
    const copy = duplicateOf(snapshot, new Set(["card", "note", "label"]));
    expect(copy.items.map((item) => [item.kind, item.x, item.y])).toEqual([
      ["note", 344, 34],
      ["text", 24, 324],
    ]);
    const [note, label] = copy.items;
    expect(copy.connectors).toEqual([
      expect.objectContaining({
        from: note?.id,
        to: label?.id,
        dashed: true,
        label: "Reads as",
      }),
    ]);
    expect(copy.items.map((item) => item.id)).not.toContain("note");
  });

  it("keeps a locked item locked through the board and back", () => {
    const locked = { ...itemAt(1), locked: true };
    const node = toNode(locked);
    expect(isLocked(node)).toBe(true);
    expect(node).toMatchObject({ draggable: false, deletable: false });
    expect(snapshotOf([node], []).items).toEqual([locked]);
    const unlocked = withLock(node, false);
    expect(isLocked(unlocked)).toBe(false);
    expect(snapshotOf([unlocked], []).items[0]).not.toHaveProperty("locked");
  });

  it("copies the picked items with the connectors between them", () => {
    const snapshot: CanvasSnapshot = {
      items,
      connectors: [
        {
          ...CONNECTOR_STYLE,
          id: "inner",
          from: "note",
          to: "step",
          fromSide: "right",
          toSide: "left",
        },
        {
          ...CONNECTOR_STYLE,
          id: "outer",
          from: "card",
          to: "note",
          fromSide: "right",
          toSide: "left",
        },
      ],
    };
    const clip = clipOf(snapshot, new Set(["note", "step"]));
    expect(clip.items.map((item) => item.id)).toEqual(["note", "step"]);
    expect(clip.connectors.map((connector) => connector.id)).toEqual(["inner"]);
    expect(clipText(clip)).toBe("Why this font\n\nShip it");
  });

  it("pastes a clip centred on the point with fresh, unlocked copies", () => {
    const clip: CanvasSnapshot = {
      items: [{ ...itemAt(0), locked: true }, itemAt(1)],
      connectors: [
        {
          ...CONNECTOR_STYLE,
          id: "link",
          from: "card",
          to: "note",
          fromSide: "right",
          toSide: "left",
        },
      ],
    };
    const pasted = pasteOf(clip, { x: 1000, y: 1000 }, new Set());
    expect(pasted.items.map((item) => [item.kind, item.x, item.y])).toEqual([
      ["save", 744, 888],
      ["note", 1064, 898],
    ]);
    expect(pasted.items.some((item) => item.locked)).toBe(false);
    const [card, note] = pasted.items;
    expect(pasted.connectors).toEqual([
      expect.objectContaining({ from: card?.id, to: note?.id }),
    ]);
  });

  it("leaves out Saves the board already holds when pasting", () => {
    const pasted = pasteOf(
      { items: items.slice(0, 2), connectors: [] },
      { x: 0, y: 0 },
      new Set(["save-1"]),
    );
    expect(pasted.items.map((item) => item.kind)).toEqual(["note"]);
    expect(
      pasteOf(
        { items: items.slice(0, 1), connectors: [] },
        { x: 0, y: 0 },
        new Set(["save-1"]),
      ).items,
    ).toEqual([]);
  });

  it("keeps an Excerpt card on a board once, through duplicate and paste", () => {
    const excerpt: CanvasItem = {
      kind: "excerpt",
      id: "quote",
      excerptId: "01JD0000000000000000000000",
      x: 0,
      y: 0,
      width: 280,
      height: 200,
    };
    const note: CanvasItem = {
      kind: "note",
      id: "beside",
      x: 320,
      y: 0,
      width: 192,
      height: 192,
      text: "Why it matters",
      color: "yellow",
    };
    const snapshot = { items: [excerpt, note], connectors: [] };

    expect(
      duplicateOf(snapshot, new Set(["quote", "beside"])).items.map(
        (item) => item.kind,
      ),
    ).toEqual(["note"]);
    expect(
      pasteOf(
        snapshot,
        { x: 0, y: 0 },
        new Set(["excerpt:01JD0000000000000000000000"]),
      ).items.map((item) => item.kind),
    ).toEqual(["note"]);
    expect(
      pasteOf(snapshot, { x: 0, y: 0 }, new Set()).items.map(
        (item) => item.kind,
      ),
    ).toEqual(["excerpt", "note"]);
    expect(toItem(toNode(excerpt))).toEqual(excerpt);
  });

  it("places new Excerpt cards in a row centred on the point", () => {
    const placed = placeExcerpts(
      ["01JD0000000000000000000000", "01JD0000000000000000000001"],
      { x: 0, y: 0 },
    );
    expect(placed.map((item) => [item.kind, item.x, item.y])).toEqual([
      ["excerpt", -312, -96],
      ["excerpt", 16, -96],
    ]);
  });

  it("sizes pasted text to its lines", () => {
    expect(textAt({ x: 0, y: 0 }, "one\ntwo\nthree")).toMatchObject({
      kind: "text",
      text: "one\ntwo\nthree",
      height: 4 * GRID,
    });
  });

  const frames: Array<Bounds> = [
    { id: "a", x: 0, y: 0, width: 100, height: 50 },
    { id: "b", x: 300, y: 40, width: 60, height: 100 },
    { id: "c", x: 120, y: 200, width: 40, height: 20 },
  ];

  it("aligns frames to the edges and centres of their shared bounds", () => {
    expect(Object.fromEntries(alignFrames(frames, "left"))).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 0, y: 40 },
      c: { x: 0, y: 200 },
    });
    expect(Object.fromEntries(alignFrames(frames, "right"))).toEqual({
      a: { x: 260, y: 0 },
      b: { x: 300, y: 40 },
      c: { x: 320, y: 200 },
    });
    expect(Object.fromEntries(alignFrames(frames, "middle"))).toEqual({
      a: { x: 0, y: 85 },
      b: { x: 300, y: 60 },
      c: { x: 120, y: 100 },
    });
  });

  it("spaces frames evenly between the outermost two", () => {
    expect(Object.fromEntries(distributeFrames(frames, "horizontal"))).toEqual({
      a: { x: 0, y: 0 },
      c: { x: 180, y: 200 },
      b: { x: 300, y: 40 },
    });
    expect(distributeFrames(frames.slice(0, 2), "vertical").size).toBe(0);
  });

  it("tidies frames into a near-square grid in reading order", () => {
    const tidy = tidyFrames([
      ...frames,
      { id: "d", x: 500, y: 0, width: 80, height: 80 },
    ]);
    expect(Object.fromEntries(tidy)).toEqual({
      a: { x: 0, y: 0 },
      d: { x: 100 + GRID, y: 0 },
      c: { x: 0, y: 80 + GRID },
      b: { x: 100 + GRID, y: 80 + GRID },
    });
  });

  it("moves picked entries through the paint order", () => {
    const list = ["a", "b", "c", "d"].map((id) => ({ id }));
    const picked = new Set(["a", "c"]);
    expect(idsOf(reorder(list, picked, "front"))).toEqual(["b", "d", "a", "c"]);
    expect(idsOf(reorder(list, picked, "back"))).toEqual(["a", "c", "b", "d"]);
    expect(idsOf(reorder(list, picked, "forward"))).toEqual([
      "b",
      "a",
      "d",
      "c",
    ]);
    expect(idsOf(reorder(list, new Set(["b", "c"]), "backward"))).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
  });

  it("undoes and redoes snapshots in order", () => {
    const history = createHistory(2);
    const first = snapshotOf(items.slice(0, 1).map(toNode), []);
    const second = snapshotOf(items.map(toNode), []);
    const third = snapshotOf([] satisfies Array<CanvasNode>, []);
    history.record(first);
    history.record(second);
    expect(history.undo(third)).toBe(second);
    expect(history.undo(second)).toBe(first);
    expect(history.undo(first)).toBeNull();
    expect(history.redo(first)).toBe(second);
    expect(history.redo(second)).toBe(third);
    expect(history.redo(third)).toBeNull();
  });

  it("round-trips sections, tables, code, topics, groups, and text styles", () => {
    const extra: Array<CanvasItem> = [
      {
        kind: "section",
        id: "area",
        x: -48,
        y: -72,
        width: 720,
        height: 480,
        title: "Research",
        color: "green",
      },
      {
        kind: "table",
        id: "grid",
        x: 0,
        y: 600,
        width: 288,
        height: 96,
        rows: [
          ["Name", "Score"],
          ["Pond", "10"],
        ],
        color: "blue",
        textSize: "large",
        group: "pair",
      },
      {
        kind: "code",
        id: "snippet",
        x: 400,
        y: 600,
        width: 432,
        height: 216,
        text: "const a = 1;",
        language: "typescript",
        group: "pair",
      },
      {
        kind: "topic",
        id: "idea",
        x: 0,
        y: 900,
        width: 192,
        height: 48,
        text: "Idea",
        color: "pink",
        font: "bookish",
      },
    ];
    const nodes = extra.map(toNode);
    expect(nodes[0]?.zIndex).toBe(-1);
    const content = contentOf(nodes, [], { x: 0, y: 0, zoom: 1 }, true);
    expect(CanvasContentSchema.parse(content).items).toEqual(extra);
  });

  it("keeps a hidden background grid with the Canvas", () => {
    const content = contentOf([], [], { x: 0, y: 0, zoom: 1 }, false);
    expect(CanvasContentSchema.parse(content).grid).toBe(false);
  });

  it("shows the grid on Canvases stored before it could be hidden", () => {
    const parsed = CanvasContentSchema.parse({
      viewport: { x: 0, y: 0, zoom: 1 },
      items: [],
      connectors: [],
    });
    expect(parsed.grid).toBe(true);
  });

  it("selects and deselects every member of a group together", () => {
    const nodes = [
      withGroup(toNode(itemAt(0)), "g"),
      withGroup(toNode(itemAt(1)), "g"),
      toNode(itemAt(2)),
    ];
    expect(
      selectionsOf(
        groupChanges(nodes, [{ type: "select", id: "card", selected: true }]),
      ),
    ).toEqual([
      ["card", true],
      ["note", true],
    ]);
    expect(
      selectionsOf(
        groupChanges(nodes, [
          { type: "select", id: "note", selected: false },
          { type: "select", id: "step", selected: true },
        ]),
      ),
    ).toEqual([
      ["step", true],
      ["card", false],
      ["note", false],
    ]);
    expect(withGroup(nodes[0] ?? toNode(itemAt(0)), null).data.group).toBe(
      undefined,
    );
  });

  it("gives duplicated groups a fresh group shared by the copies", () => {
    const nodes = [
      withGroup(toNode(itemAt(1)), "g"),
      withGroup(toNode(itemAt(2)), "g"),
    ];
    const copy = duplicateOf(snapshotOf(nodes, []), new Set(["note", "step"]));
    const groups = new Set(copy.items.map((item) => item.group));
    expect(groups.size).toBe(1);
    expect(groups.has("g")).toBe(false);
    expect(groups.has(undefined)).toBe(false);
  });

  it("finds the items wholly inside a section", () => {
    const section = { id: "area", x: 0, y: 0, width: 500, height: 500 };
    expect(
      sectionContents(section, [
        section,
        { id: "inside", x: 10, y: 10, width: 100, height: 100 },
        { id: "across", x: 450, y: 10, width: 100, height: 100 },
        { id: "outside", x: 600, y: 0, width: 10, height: 10 },
      ]),
    ).toEqual(["inside"]);
  });

  it("grows and shrinks a table one cell at a time", () => {
    const table = {
      kind: "table" as const,
      id: "grid",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rows: [
        ["a", "b"],
        ["c", "d"],
      ],
      color: "gray" as const,
    };
    const taller = resizeTable(table, "add-row");
    expect(taller.rows).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["", ""],
    ]);
    expect(taller.height).toBe(150);
    const narrower = resizeTable(table, "remove-column");
    expect(narrower.rows).toEqual([["a"], ["c"]]);
    expect(narrower.width).toBe(100);
    expect(resizeTable(narrower, "remove-column")).toBe(narrower);
  });

  it("reads arrow flags as caps until a cap is set", () => {
    expect(capsOf({ ...CONNECTOR_STYLE, startArrow: true })).toEqual({
      start: "arrow",
      end: "arrow",
    });
    const patched = { ...CONNECTOR_STYLE, ...withCap("end", "diamond") };
    expect(capsOf(patched)).toEqual({ start: "none", end: "diamond" });
    expect(patched.endArrow).toBe(true);
    expect(withCap("start", "none")).toEqual({
      start: "none",
      startArrow: false,
    });
  });

  it("branches topics to the right and centres each subtree on its parent", () => {
    const root: CanvasItem = {
      kind: "topic",
      id: "root",
      x: 0,
      y: 0,
      width: 192,
      height: 48,
      text: "Root",
      color: "blue",
    };
    const first = branchOf({ items: [root], connectors: [] }, "root", "child");
    if (!first) throw new Error("No branch");
    const second = branchOf(first.snapshot, first.created, "sibling");
    if (!second) throw new Error("No sibling");
    const { items: placed, connectors } = second.snapshot;
    expect(connectors.map((connector) => connector.from)).toEqual([
      "root",
      "root",
    ]);
    expect(connectors.every((connector) => connector.end === "none")).toBe(
      true,
    );
    const [, top, bottom] = placed;
    expect(top?.x).toBe(192 + 72);
    expect(bottom?.x).toBe(192 + 72);
    expect(top?.y).toBe(-36);
    expect(bottom?.y).toBe(36);
    expect(placed[0]?.y).toBe(0);
  });
});

describe("promoting a sticky note to a Note Save", () => {
  const note: CanvasItem = {
    kind: "note",
    id: "sticky",
    x: 96,
    y: 144,
    width: 192,
    height: 192,
    text: "Call the printer",
    color: "yellow",
    group: "cluster",
  };

  it("puts the Save's card where the note was, under the note's id", () => {
    const [card] = withPromotedNotes(
      [toNode(note)],
      new Map([["sticky", { text: "Call the printer", saveId: "note-save" }]]),
    );
    expect(card).toMatchObject({
      id: "sticky",
      type: "save",
      position: { x: 96, y: 144 },
      selected: true,
      data: { saveId: "note-save", group: "cluster" },
    });
  });

  it("keeps connectors to the note attached to its card", () => {
    const other = noteAt({ x: 600, y: 240 }, "blue");
    const nodes = withPromotedNotes(
      [toNode(note), toNode(other)],
      new Map([["sticky", { text: "Call the printer", saveId: "note-save" }]]),
    );
    const edge = toEdge({
      ...CONNECTOR_STYLE,
      id: "link",
      from: "sticky",
      to: other.id,
      fromSide: "right",
      toSide: "left",
    });
    expect(snapshotOf(nodes, [edge]).connectors).toHaveLength(1);
  });

  it("leaves a note whose text changed meanwhile, so no text is lost", () => {
    const [kept] = withPromotedNotes(
      [toNode({ ...note, text: "Call the printer at 9" })],
      new Map([["sticky", { text: "Call the printer", saveId: "note-save" }]]),
    );
    expect(kept).toMatchObject({
      type: "note",
      data: { text: "Call the printer at 9" },
    });
  });

  it("brings the sticky note back on undo", () => {
    const history = createHistory();
    const before = snapshotOf([toNode(note)], []);
    history.record(before);
    const after = withPromotedNotes(
      [toNode(note)],
      new Map([["sticky", { text: "Call the printer", saveId: "note-save" }]]),
    );
    const restored = history.undo(snapshotOf(after, []));
    expect(restored?.items).toEqual([note]);
  });
});
