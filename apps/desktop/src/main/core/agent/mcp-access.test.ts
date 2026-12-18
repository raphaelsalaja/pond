import { DEFAULT_PREFS } from "@pond/schema";
import { describe, expect, it } from "vitest";
import { mcpAccessAllowed } from "./mcp-access";

describe("mcp access", () => {
  it("defaults to on", () => {
    expect(mcpAccessAllowed(DEFAULT_PREFS, "search")).toBe(true);
    expect(mcpAccessAllowed(DEFAULT_PREFS, "export")).toBe(true);
  });

  it("keeps memory writes off until the person turns them on", () => {
    expect(mcpAccessAllowed(DEFAULT_PREFS, "remember")).toBe(false);
    const prefs = {
      ...DEFAULT_PREFS,
      agent: { ...DEFAULT_PREFS.agent, mcpRemember: true },
    };
    expect(mcpAccessAllowed(prefs, "remember")).toBe(true);
  });

  it("keeps library edits off until the person turns them on", () => {
    expect(mcpAccessAllowed(DEFAULT_PREFS, "edit")).toBe(false);
  });

  it("turns a group off from prefs", () => {
    const prefs = {
      ...DEFAULT_PREFS,
      agent: { ...DEFAULT_PREFS.agent, mcpSearch: false },
    };
    expect(mcpAccessAllowed(prefs, "search")).toBe(false);
    expect(mcpAccessAllowed(prefs, "open")).toBe(true);
  });
});
