import type { ExcerptView } from "@shared/excerpt-contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { primarySelection } from "@/features/saves/navigation";
import { bridge } from "@/shared/test/pond-bridge";
import {
  revealFor,
  setPendingReveal,
  takePendingNoteReveal,
  takePendingReveal,
} from "../state/reveal";
import { excerptPlace, excerptTime } from "./excerpt-text";
import { openExcerptLink, openExcerptSource } from "./open";

const ID = "01JD0000000000000000000000";

function view(overrides: Partial<ExcerptView> = {}): ExcerptView {
  return {
    excerpt: {
      id: ID,
      version: 1,
      kind: "text",
      source: "note",
      asset: "note.md",
      sourceTitle: "Note",
      sourceSha256: null,
      capturedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      actor: "user",
      comments: [],
      selector: {
        quote: { exact: "Old words.", prefix: "Before ", suffix: " After" },
        position: { start: 7, end: 17 },
        heading: null,
      },
      body: "Old words.",
    },
    state: "changed",
    match: { start: 7, end: 17, text: "New words.", hint: 0.4 },
    sourceTitle: "Note",
    ...overrides,
  };
}

let shown: Array<string> = [];
const NoticeSchema = z.object({ detail: z.object({ title: z.string() }) });
const listen = (event: Event) => {
  const notice = NoticeSchema.safeParse(event);
  if (notice.success) shown.push(notice.data.detail.title);
};

beforeEach(() => {
  shown = [];
  primarySelection.set(null);
  window.addEventListener("pond:notification", listen);
});

afterEach(() => {
  window.removeEventListener("pond:notification", listen);
  takePendingReveal("note");
});

describe("opening an Excerpt's passage", () => {
  it("looks for the passage as it reads now, near where it is now", () => {
    expect(revealFor(view())).toEqual({
      saveId: "note",
      excerptId: ID,
      kind: "text",
      asset: "note.md",
      quote: { exact: "New words.", prefix: "Before ", suffix: " After" },
      hint: 0.4,
      page: null,
      rect: null,
      span: null,
    });
  });

  it("opens the source with the passage waiting to be shown, once", () => {
    openExcerptSource(view());
    expect(primarySelection.get()).toBe("note");
    expect(takePendingReveal("note")?.excerptId).toBe(ID);
    expect(takePendingReveal("note")).toBeNull();
  });

  it("leaves a PDF's passage for the PDF, even when the Note is open", () => {
    setPendingReveal({
      ...revealFor(view()),
      kind: "pdf-text",
      asset: "paper.pdf",
      page: 2,
    });
    expect(takePendingNoteReveal("note")).toBeNull();
    expect(takePendingReveal("note", "paper.pdf")?.page).toBe(2);
    setPendingReveal(revealFor(view()));
    expect(takePendingNoteReveal("note")?.excerptId).toBe(ID);
  });

  it("says why a trashed source can't be opened, and opens nothing", () => {
    openExcerptSource(view({ state: "trashed", match: null }));
    expect(primarySelection.get()).toBeNull();
    expect(shown).toEqual(["Couldn't open the passage"]);
  });

  it("refuses a link to another Library and leaves other links to the caller", () => {
    bridge.use({ libraryId: () => "here" });
    expect(openExcerptLink(`pond://excerpt/${ID}?library=elsewhere`)).toBe(
      true,
    );
    expect(shown).toEqual(["This link belongs to another Library"]);
    expect(openExcerptLink("https://example.com")).toBe(false);
  });
});

describe("where an Excerpt was kept", () => {
  const base = view().excerpt;

  it("names the page, the span of time or the heading", () => {
    expect(
      excerptPlace({
        ...base,
        kind: "pdf-region",
        selector: { page: 4, rect: { x: 0, y: 0, w: 1, h: 1 } },
      }),
    ).toBe("Page 4");
    expect(
      excerptPlace({
        ...base,
        kind: "time-span",
        selector: { start: 72.4, end: 3725 },
      }),
    ).toBe("1:12–1:02:05");
    expect(
      excerptPlace({
        ...base,
        kind: "image-region",
        selector: { rect: { x: 0, y: 0, w: 1, h: 1 }, frameIndex: 2 },
      }),
    ).toBe("Region of Frame 3");
    expect(excerptPlace(base)).toBeNull();
    expect(excerptTime(9.9)).toBe("0:09");
  });
});
