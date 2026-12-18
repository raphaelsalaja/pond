import { describe, expect, it, vi } from "vitest";
import { boardItems } from "./board-menu";
import type { MenuTarget } from "./board-menu";

const NODES: Extract<MenuTarget, { kind: "nodes" }> = {
  kind: "nodes",
  count: 1,
  movable: 1,
  locked: false,
  grouped: false,
  duplicable: false,
  canRotate: true,
  canFlip: false,
  canConvert: false,
  canSort: false,
  canPromote: false,
  canCrop: true,
  cropped: false,
  details: "shown",
  canQuick: false,
};

function labels(target: MenuTarget): Array<unknown> {
  return boardItems(target, vi.fn()).flatMap((entry) =>
    "label" in entry ? [entry.label] : [],
  );
}

describe("the background grid in the board menu", () => {
  const PANE = { kind: "pane", minimap: true, grid: true } as const;

  it("offers to hide the grid while it shows", () => {
    expect(labels(PANE)).toContain("Hide Background Grid");
    expect(labels(PANE)).not.toContain("Show Background Grid");
  });

  it("offers to show the grid once it is hidden", () => {
    expect(labels({ ...PANE, grid: false })).toContain("Show Background Grid");
  });

  it("runs the grid command", () => {
    const run = vi.fn();
    const hide = boardItems(PANE, run).find(
      (entry) => "label" in entry && entry.label === "Hide Background Grid",
    );
    if (hide && "onClick" in hide) hide.onClick?.();
    expect(run).toHaveBeenCalledWith({ type: "grid" });
  });
});

describe("save details in the board menu", () => {
  it("offers to hide details while a selected Save shows them", () => {
    expect(labels(NODES)).toContain("Hide Details");
    expect(labels(NODES)).not.toContain("Show Details");
  });

  it("offers to show details once every selected Save hides them", () => {
    expect(labels({ ...NODES, details: "hidden" })).toContain("Show Details");
  });

  it("leaves both out without a Save in the selection", () => {
    const names = labels({ ...NODES, details: null });
    expect(names).not.toContain("Hide Details");
    expect(names).not.toContain("Show Details");
  });

  it("runs the details command with the direction it names", () => {
    const run = vi.fn();
    const hide = boardItems(NODES, run).find(
      (entry) => "label" in entry && entry.label === "Hide Details",
    );
    if (hide && "onClick" in hide) hide.onClick?.();
    expect(run).toHaveBeenCalledWith({ type: "details", show: false });
  });
});

describe("saving a sticky note as a Note", () => {
  it("offers it while a sticky note is selected", () => {
    expect(labels({ ...NODES, canPromote: true })).toContain("Save as Note");
  });

  it("leaves it out without a sticky note", () => {
    expect(labels(NODES)).not.toContain("Save as Note");
  });

  it("runs the promote command", () => {
    const run = vi.fn();
    const entry = boardItems({ ...NODES, canPromote: true }, run).find(
      (candidate) => "label" in candidate && candidate.label === "Save as Note",
    );
    if (entry && "onClick" in entry) entry.onClick?.();
    expect(run).toHaveBeenCalledWith({ type: "promote-notes" });
  });
});
