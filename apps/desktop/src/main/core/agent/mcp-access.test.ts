import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS, PrefsSchema } from "@pond/schema";
import { app } from "electron";
import { expect, it } from "vitest";
import { libraryAccess } from "../../../shared/mcp-access";
import { writeLibraryPointer } from "../../lib/library-pointer";
import { invalidatePaths } from "../../paths";
import { invalidatePrefs, getPrefs } from "../prefs";
import { mergeAppSlice, normalizeStoredPrefs } from "../prefs-scope";
import { mcpToolAllowed } from "./mcp-access";

it("denies every tool when preferences cannot be read", async () => {
  const root = mkdtempSync(join(tmpdir(), "pond-mcp-access-"));
  const previous = app.getPath("userData");
  const groups = ["search", "export", "open", "remember", "edit"] as const;
  try {
    app.setPath("userData", root);
    invalidatePaths();
    invalidatePrefs();
    writeLibraryPointer(join(root, "generated.pond"));
    mkdirSync(join(root, "global.db"));
    for (const group of groups) expect(await mcpToolAllowed(group)).toBe(false);

    const file = join(root, "file");
    writeFileSync(file, "");
    app.setPath("userData", join(file, "blocked"));
    invalidatePaths();
    invalidatePrefs();
    await expect(getPrefs()).rejects.toThrow();
    for (const group of groups) expect(await mcpToolAllowed(group)).toBe(false);
  } finally {
    app.setPath("userData", previous);
    invalidatePaths();
    invalidatePrefs();
    rmSync(root, { recursive: true, force: true });
  }
});

it("requires search for edits even when edit is enabled", () => {
  const defaults = {
    ...DEFAULT_PREFS.agent.mcpAccess.defaults,
    search: false,
    edit: true,
  };
  const { agent } = mergeAppSlice({ agent: { mcpAccess: { defaults } } });
  expect(libraryAccess(agent, "A").edit).toBe(false);
});

it("denies only the malformed Library and preserves other choices", () => {
  const defaults = { ...DEFAULT_PREFS.agent.mcpAccess.defaults, export: false };
  const A = { ...defaults, search: false, remember: true };
  const libraries = { A, B: null, C: { ...defaults, search: "yes" } };
  const { agent } = PrefsSchema.parse({
    agent: { mcpAccess: { defaults, libraries } },
  });
  expect(libraryAccess(agent, "A")).toEqual(A);
  expect(libraryAccess(agent, "new")).toEqual(defaults);
  for (const id of ["B", "C"])
    expect(libraryAccess(agent, id)).toEqual({
      search: false,
      export: false,
      remember: false,
      edit: false,
    });
});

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
