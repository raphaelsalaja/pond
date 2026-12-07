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
