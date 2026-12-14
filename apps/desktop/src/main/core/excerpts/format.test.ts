import { describe, expect, it } from "vitest";
import type { Excerpt } from "../../../shared/excerpt-contracts";
import {
  excerptIdFromFileName,
  parseExcerptFile,
  serializeExcerpt,
} from "./format";

const ID = "01JZ9QK3M4N5P6Q7R8S9T0V1W2";

const excerpt: Excerpt = {
  id: ID,
  version: 1,
  kind: "text",
  source: "01JZ7ABCDEF0123456789XYZAB",
  asset: "note.md",
  sourceTitle: "Pricing research",
  sourceSha256: "a".repeat(64),
  capturedAt: "2026-12-13T09:12:00.000Z",
  updatedAt: "2026-12-13T09:12:00.000Z",
  actor: "user",
  comments: [],
  selector: {
    quote: {
      exact: "Tiered pricing anchors on the middle plan.",
      prefix: "the three plans we tested. ",
      suffix: " That held across",
    },
    position: { start: 1043, end: 1085 },
    heading: "Findings",
  },
  body: "Tiered pricing anchors on the **middle** plan.\n\n- one\n  - two",
};

describe("Excerpt files", () => {
  it("round-trips every field and the snapshot", () => {
    const text = serializeExcerpt(excerpt);
    const parsed = parseExcerptFile(text);
    expect(parsed).toEqual({ ok: true, excerpt, extra: {} });
    expect(text.startsWith("---\nversion: 1\nid: ")).toBe(true);
  });

  it("keeps keys a newer Pond added", () => {
    const text = serializeExcerpt(excerpt, { colour: "amber" });
    const parsed = parseExcerptFile(text);
    expect(parsed.ok && parsed.extra).toEqual({ colour: "amber" });
    expect(parsed.ok && serializeExcerpt(parsed.excerpt, parsed.extra)).toBe(
      text,
    );
  });

  it("refuses a newer version without guessing", () => {
    const text = serializeExcerpt(excerpt).replace("version: 1", "version: 2");
    expect(parseExcerptFile(text)).toMatchObject({
      ok: false,
      reason: "version",
    });
  });

  it("reports a missing field and a selector that doesn't fit its kind", () => {
    const noSource = serializeExcerpt(excerpt).replace(/^source: .*\n/m, "");
    expect(parseExcerptFile(noSource)).toMatchObject({
      ok: false,
      reason: "fields",
    });
    const wrongKind = serializeExcerpt(excerpt).replace(
      "kind: text",
      "kind: time-span",
    );
    expect(parseExcerptFile(wrongKind)).toMatchObject({
      ok: false,
      reason: "fields",
    });
  });

  it("reports a file with no frontmatter", () => {
    expect(parseExcerptFile("Just a passage.")).toMatchObject({
      ok: false,
      reason: "frontmatter",
    });
  });

  it("reads every kind's selector", () => {
    const kinds: Array<Excerpt> = [
      {
        ...excerpt,
        kind: "pdf-text",
        selector: {
          page: 3,
          quote: { exact: "A line", prefix: "", suffix: "" },
          position: { start: 0, end: 6 },
        },
      },
      {
        ...excerpt,
        kind: "pdf-region",
        selector: { page: 2, rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } },
      },
      {
        ...excerpt,
        kind: "image-region",
        selector: { rect: { x: 0, y: 0, w: 1, h: 0.5 }, frameIndex: 0 },
      },
      { ...excerpt, kind: "time-span", selector: { start: 12.5, end: 40 } },
    ];
    for (const item of kinds) {
      expect(parseExcerptFile(serializeExcerpt(item))).toEqual({
        ok: true,
        excerpt: item,
        extra: {},
      });
    }
  });

  it("only takes a file named for a ULID as an Excerpt", () => {
    expect(excerptIdFromFileName(`${ID}.md`)).toBe(ID);
    expect(excerptIdFromFileName(`${ID} copy.md`)).toBeNull();
    expect(excerptIdFromFileName("notes.md")).toBeNull();
  });
});
