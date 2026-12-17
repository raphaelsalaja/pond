import { DEFAULT_PREFS } from "@pond/schema";
import { expect, it } from "vitest";
import { libraryAccess } from "../../../shared/mcp-access";
import { mergeAppSlice, normalizeStoredPrefs } from "../prefs-scope";

it("allows reads and exports by default only for identified Libraries", () => {
  expect(libraryAccess(DEFAULT_PREFS.agent, "A")).toEqual({
    search: true,
    export: true,
    remember: false,
    edit: false,
  });
  for (const id of [null, "unbound"]) {
    expect(libraryAccess(DEFAULT_PREFS.agent, id)).toEqual({
      search: false,
      export: false,
      remember: false,
      edit: false,
    });
  }
});

it("inherits the old choices once and keeps later changes local to each Library", () => {
  const legacy = {
    mcpSearch: true,
    mcpExport: false,
    mcpEdit: true,
    mcpRemember: true,
    mcpOpen: false,
  };
  const stored = normalizeStoredPrefs({
    version: 3,
    app: { agent: legacy },
    pending: null,
  });
  const { agent } = mergeAppSlice(stored.app);
  const choices = { search: true, export: false, edit: true, remember: true };
  expect(agent.mcpOpen).toBe(false);
  expect(libraryAccess(agent, "A")).toEqual(choices);
  expect(libraryAccess(agent, "B")).toEqual(choices);
  const app = mergeAppSlice(stored.app, {
    agent: { mcpAccess: { libraries: { B: { ...choices, remember: false } } } },
  });
  const reloaded = normalizeStoredPrefs({ ...stored, app });
  const next = mergeAppSlice(reloaded.app).agent;
  expect(libraryAccess(next, "B").remember).toBe(false);
  expect(libraryAccess(next, "new")).toEqual(choices);
});
