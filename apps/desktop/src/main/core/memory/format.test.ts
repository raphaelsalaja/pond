import { describe, expect, it } from "vitest";
import {
  isMemoryPath,
  MEMORY_FORMAT_VERSION,
  parseMemoryFile,
  plainMemoryId,
  serializeMemoryUnit,
} from "./format";

const MODIFIED = new Date("2026-12-01T09:00:00.000Z");

const VALID = `---
version: 1
id: 01JZMEMORY0000000000000001
kind: preference
scope: project:pond
recordedAt: 2026-12-07T10:00:00.000Z
actor: user
saves: [save-a, save-b]
pinned: true
---

# Review style

Fix contributor PRs directly instead of requesting changes.
`;

describe("parseMemoryFile", () => {
  it("reads a unit's frontmatter and body", () => {
    const parsed = parseMemoryFile("projects/pond.md", VALID, MODIFIED);
    expect(parsed).toEqual({
      ok: true,
      unit: {
        id: "01JZMEMORY0000000000000001",
        path: "projects/pond.md",
        version: 1,
        kind: "preference",
        scope: "project:pond",
        occurredAt: null,
        recordedAt: "2026-12-07T10:00:00.000Z",
        actor: "user",
        saves: ["save-a", "save-b"],
        supersedes: null,
        title: "Review style",
        body: "# Review style\n\nFix contributor PRs directly instead of requesting changes.",
        extra: { pinned: true },
        managed: true,
      },
    });
  });

  it("indexes a plain Markdown file under an id from its path", () => {
    const parsed = parseMemoryFile(
      "Rules for Agents.md",
      "Always run the checks.\n",
      MODIFIED,
    );
    expect(parsed.ok && parsed.unit).toMatchObject({
      id: "file-Rules-for-Agents",
      kind: "context",
      scope: "global",
      actor: "user",
      recordedAt: MODIFIED.toISOString(),
      title: "Rules for Agents",
      body: "Always run the checks.",
      managed: false,
    });
  });

  it("reports frontmatter that isn't YAML", () => {
    const parsed = parseMemoryFile(
      "broken.md",
      "---\nid: [unclosed\nkind: world\n---\nBody\n",
      MODIFIED,
    );
    expect(parsed).toMatchObject({ ok: false, reason: "frontmatter" });
  });

  it("reports frontmatter with no closing line", () => {
    const parsed = parseMemoryFile(
      "open.md",
      "---\nversion: 1\nid: abc\n\nBody with no end\n",
      MODIFIED,
    );
    expect(parsed).toMatchObject({ ok: false, reason: "frontmatter" });
  });

  it("reports frontmatter that isn't a map", () => {
    const parsed = parseMemoryFile(
      "list.md",
      "---\n- one\n- two\n---\nBody\n",
      MODIFIED,
    );
    expect(parsed).toMatchObject({ ok: false, reason: "frontmatter" });
  });

  it("reports a missing or invalid field by name", () => {
    const missing = parseMemoryFile(
      "missing.md",
      "---\nversion: 1\nid: abc\nkind: world\nactor: user\n---\nBody\n",
      MODIFIED,
    );
    expect(missing).toMatchObject({ ok: false, reason: "fields" });
    expect(!missing.ok && missing.message).toContain("recordedAt");

    const kind = parseMemoryFile(
      "kind.md",
      VALID.replace("kind: preference", "kind: gossip"),
      MODIFIED,
    );
    expect(!kind.ok && kind.message).toContain("kind");

    const id = parseMemoryFile(
      "id.md",
      VALID.replace("id: 01JZMEMORY0000000000000001", "id: ../escape"),
      MODIFIED,
    );
    expect(!id.ok && id.message).toContain("id");
  });

  it("leaves a file from a newer format alone", () => {
    const parsed = parseMemoryFile(
      "future.md",
      VALID.replace("version: 1", `version: ${MEMORY_FORMAT_VERSION + 1}`),
      MODIFIED,
    );
    expect(parsed).toMatchObject({ ok: false, reason: "version" });
  });
});

describe("serializeMemoryUnit", () => {
  it("round-trips a unit, keeping keys Pond doesn't know", () => {
    const parsed = parseMemoryFile("projects/pond.md", VALID, MODIFIED);
    if (!parsed.ok) throw new Error(parsed.message);
    const text = serializeMemoryUnit(parsed.unit);
    expect(
      text.startsWith("---\nversion: 1\nid: 01JZMEMORY0000000000000001\n"),
    ).toBe(true);
    expect(parseMemoryFile("projects/pond.md", text, MODIFIED)).toEqual(parsed);
  });

  it("quotes text that YAML would read as something else", () => {
    const text = serializeMemoryUnit({
      id: "abc",
      version: 1,
      kind: "world",
      scope: "yes",
      occurredAt: null,
      recordedAt: "2026-12-07T10:00:00.000Z",
      actor: "mcp: cursor",
      saves: [],
      supersedes: null,
      body: "Body",
      extra: {},
    });
    const parsed = parseMemoryFile("abc.md", text, MODIFIED);
    expect(parsed.ok && parsed.unit).toMatchObject({
      scope: "yes",
      actor: "mcp: cursor",
    });
  });
});

describe("memory paths", () => {
  it("accepts relative Markdown paths inside memory/", () => {
    expect(isMemoryPath("Context.md")).toBe(true);
    expect(isMemoryPath("projects/pond.md")).toBe(true);
  });

  it("refuses paths that escape, hide or aren't Markdown", () => {
    expect(isMemoryPath("../items/x.md")).toBe(false);
    expect(isMemoryPath("/etc/passwd.md")).toBe(false);
    expect(isMemoryPath("projects/.hidden.md")).toBe(false);
    expect(isMemoryPath(String.raw`projects\pond.md`)).toBe(false);
    expect(isMemoryPath("notes.txt")).toBe(false);
  });

  it("keeps a plain file's id inside the id limits", () => {
    expect(plainMemoryId(`${"a".repeat(200)}.md`)).toHaveLength(64);
    expect(plainMemoryId("...md")).toBe("file-memory");
  });
});
