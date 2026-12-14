import { describe, expect, it } from "vitest";
import type { Excerpt } from "../../../shared/excerpt-contracts";
import { sha256Hex } from "../../lib/sha256";
import { anchorExcerpt, captureText } from "./anchor";
import type { ExcerptSource } from "./anchor";

const NOTE = [
  "# Pricing research",
  "",
  "We tested the three plans.",
  "",
  "## Findings",
  "",
  "Tiered pricing anchors on the middle plan. That held across every cohort.",
  "",
  "- Nested lists",
  "  - keep their items",
  "",
  "| Plan | Share |",
  "| --- | --- |",
  "| Middle | 61% |",
  "",
  "```",
  "price = middle",
  "```",
].join("\n");

function excerptFrom(source: string, snapshot: string): Excerpt {
  const capture = captureText(source, snapshot, null);
  if (!capture) throw new Error("snapshot not in source");
  return {
    id: "01JZ9QK3M4N5P6Q7R8S9T0V1W2",
    version: 1,
    kind: "text",
    source: "save-1",
    asset: "note.md",
    sourceTitle: "Pricing research",
    sourceSha256: sha256Hex(source),
    capturedAt: "2026-12-13T09:12:00.000Z",
    updatedAt: "2026-12-13T09:12:00.000Z",
    actor: "user",
    comments: [],
    selector: capture,
    body: snapshot,
  };
}

function live(text: string | null): ExcerptSource {
  return {
    exists: true,
    trashed: false,
    locked: false,
    text,
    sha256: text === null ? null : sha256Hex(text),
  };
}

describe("captureText", () => {
  it("finds the snapshot's words and the heading above them", () => {
    const capture = captureText(
      NOTE,
      "Tiered pricing anchors on the middle plan.",
      0.5,
    );
    expect(capture).toMatchObject({
      quote: {
        exact: "Tiered pricing anchors on the middle plan.",
        suffix: "That held across every cohort. N",
      },
      heading: "Findings",
    });
  });

  it("captures nested lists, tables and code blocks", () => {
    expect(
      captureText(NOTE, "- Nested lists\n  - keep their items", null),
    ).not.toBeNull();
    expect(
      captureText(
        NOTE,
        "| Plan | Share |\n| --- | --- |\n| Middle | 61% |",
        null,
      ),
    ).not.toBeNull();
    expect(captureText(NOTE, "```\nprice = middle\n```", null)).not.toBeNull();
  });

  it("refuses a snapshot whose words aren't in the source", () => {
    expect(captureText(NOTE, "Something else entirely.", null)).toBeNull();
  });
});

describe("anchorExcerpt", () => {
  const excerpt = excerptFrom(
    NOTE,
    "Tiered pricing anchors on the middle plan.",
  );

  it("is intact while the source is untouched", () => {
    const anchor = anchorExcerpt(excerpt, live(NOTE));
    expect(anchor.state).toBe("intact");
    expect(anchor.match?.text).toBe(
      "Tiered pricing anchors on the middle plan.",
    );
  });

  it("is intact after unrelated edits before and after it", () => {
    const edited = `Intro added.\n\n${NOTE}\n\nA closing line.`;
    const anchor = anchorExcerpt(excerpt, live(edited));
    expect(anchor.state).toBe("intact");
    expect(anchor.match?.text).toBe(
      "Tiered pricing anchors on the middle plan.",
    );
  });

  it("tells a repeated quote apart by the text around it", () => {
    const repeated = NOTE.replace(
      "We tested the three plans.",
      "We tested the three plans. Tiered pricing anchors on the middle plan. Then more.",
    );
    const anchor = anchorExcerpt(excerpt, live(repeated));
    expect(anchor.state).toBe("intact");
    const reader = anchor.match ? anchor.match.start : -1;
    expect(reader).toBeGreaterThan(60);
  });

  it("reports a reworded passage as changed and shows how it reads now", () => {
    const reworded = NOTE.replace(
      "Tiered pricing anchors on the middle plan.",
      "Tiered pricing anchors on the middle tier.",
    );
    const anchor = anchorExcerpt(excerpt, live(reworded));
    expect(anchor.state).toBe("changed");
    expect(anchor.match?.text).toContain("middle tier");
  });

  it("reports a removed passage as lost", () => {
    const removed = NOTE.replace(
      "Tiered pricing anchors on the middle plan. That held across every cohort.",
      "Nothing to see.",
    );
    expect(anchorExcerpt(excerpt, live(removed))).toEqual({
      state: "lost",
      match: null,
    });
  });

  it("puts trash and deletion before the words", () => {
    expect(anchorExcerpt(excerpt, { ...live(NOTE), trashed: true }).state).toBe(
      "trashed",
    );
    expect(anchorExcerpt(excerpt, { ...live(NOTE), exists: false }).state).toBe(
      "deleted",
    );
  });

  it("calls an Excerpt of a locked Note locked without looking for its words", () => {
    expect(
      anchorExcerpt(excerpt, { ...live(null), locked: true, sha256: null }),
    ).toEqual({ state: "locked", match: null });
  });

  it("treats a region as changed once its file changes", () => {
    const region: Excerpt = {
      ...excerpt,
      kind: "image-region",
      sourceSha256: "b".repeat(64),
      selector: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 }, frameIndex: 0 },
    };
    expect(
      anchorExcerpt(region, { ...live(null), sha256: "b".repeat(64) }).state,
    ).toBe("intact");
    expect(
      anchorExcerpt(region, { ...live(null), sha256: "c".repeat(64) }).state,
    ).toBe("changed");
  });
});
