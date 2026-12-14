import { describe, expect, it } from "vitest";
import {
  blocksMarkdown,
  canonicalize,
  findExactQuote,
  findSimilarQuote,
  headingBefore,
  quoteAt,
  readerDocument,
  readerText,
} from "./excerpt-text";

describe("readerText", () => {
  it("keeps the words a reader sees and drops the Markdown around them", () => {
    const markdown = [
      "# Findings",
      "",
      "Tiered pricing **anchors** on the [middle plan](https://example.com).",
      "",
      "- one",
      "  - two with `code`",
      "1. three",
      "- [x] done",
      "",
      "> quoted ++underlined++ words",
      "",
      "![chart](chart.png)",
      "",
      "| a | b |",
      "| --- | --- |",
      "| c | d |",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");
    expect(readerText(markdown)).toBe(
      [
        "Findings",
        "Tiered pricing anchors on the middle plan.",
        "one",
        "two with code",
        "three",
        "done",
        "quoted underlined words",
        "a b",
        "c d",
        "const x = 1;",
      ].join("\n"),
    );
  });

  it("reads callouts and collapsibles as their words", () => {
    const markdown = [
      "> [!warning]",
      "> Mind the gap.",
      "",
      ":::collapse closed",
      "Details",
      "",
      "Hidden words.",
      ":::",
    ].join("\n");
    expect(readerText(markdown)).toBe("Mind the gap.\nDetails\nHidden words.");
  });

  it("notes where each heading starts", () => {
    const document = readerDocument("# One\n\nalpha\n\n## Two\n\nbeta");
    expect(document.headings).toEqual([
      { start: 0, text: "One" },
      { start: 10, text: "Two" },
    ]);
    expect(headingBefore(document.headings, 14)).toBe("Two");
    expect(headingBefore(document.headings, 5)).toBe("One");
  });
});

describe("canonicalize", () => {
  it("ignores spaces, case and curly quotes, and maps back", () => {
    const source = "It’s  THE\nplan";
    const canonical = canonicalize(source);
    expect(canonical.text).toBe("it'stheplan");
    expect(canonical.map[canonical.text.indexOf("the")]).toBe(
      source.indexOf("THE"),
    );
    expect(canonical.map.at(-1)).toBe(source.length);
  });
});

describe("findExactQuote", () => {
  const text =
    "We tested three plans. The middle plan wins. Later, the middle plan wins again in March.";

  it("finds a quote that occurs once, whatever its spacing", () => {
    const match = findExactQuote(canonicalize(text), {
      exact: "three   plans.",
      prefix: "",
      suffix: "",
    });
    expect(match && text.slice(match.start, match.end)).toBe("three plans.");
  });

  it("tells repeats apart by the text either side", () => {
    const match = findExactQuote(canonicalize(text), {
      exact: "the middle plan wins",
      prefix: "Later, ",
      suffix: " again",
    });
    expect(match?.start).toBe(text.lastIndexOf("the middle plan wins"));
  });

  it("keeps the whole of an emoji that ends the passage", () => {
    const source = "Ship it today 🚀 and rest.";
    const match = findExactQuote(canonicalize(source), {
      exact: "today 🚀",
      prefix: "",
      suffix: "",
    });
    expect(match && source.slice(match.start, match.end)).toBe("today 🚀");
  });

  it("falls back to the position hint when context doesn't decide", () => {
    const early = findExactQuote(
      canonicalize(text),
      { exact: "middle plan wins", prefix: "", suffix: "" },
      0,
    );
    const late = findExactQuote(
      canonicalize(text),
      { exact: "middle plan wins", prefix: "", suffix: "" },
      1,
    );
    expect(early?.start).toBe(text.indexOf("middle plan wins"));
    expect(late?.start).toBe(text.lastIndexOf("middle plan wins"));
  });

  it("returns nothing for words that aren't there", () => {
    expect(
      findExactQuote(canonicalize(text), {
        exact: "cheapest plan",
        prefix: "",
        suffix: "",
      }),
    ).toBeNull();
  });
});

describe("findSimilarQuote", () => {
  it("finds a reworded passage and scores it below an exact match", () => {
    const quote = {
      exact: "Tiered pricing anchors on the middle plan for most teams.",
      prefix: "",
      suffix: "",
    };
    const text =
      "Intro words here. Tiered pricing anchors on the middle plan for nearly every team. Outro words.";
    const match = findSimilarQuote(canonicalize(text), quote);
    expect(match).not.toBeNull();
    expect(match?.score).toBeGreaterThan(0.6);
    expect(match?.score).toBeLessThan(1);
    expect(match && text.slice(match.start, match.end)).toContain(
      "Tiered pricing anchors on the middle plan",
    );
  });

  it("gives up on a passage that is gone", () => {
    const quote = {
      exact: "Tiered pricing anchors on the middle plan for most teams.",
      prefix: "",
      suffix: "",
    };
    expect(
      findSimilarQuote(
        canonicalize("Nothing about prices at all in here, sadly."),
        quote,
      ),
    ).toBeNull();
  });

  it("only searches a very long source for exact matches", () => {
    const filler =
      "Lorem ipsum dolor sit amet, consectetur adipiscing. ".repeat(16_000);
    const quote = {
      exact: "A sentence that was in the note once but is now rewritten.",
      prefix: "",
      suffix: "",
    };
    expect(
      findSimilarQuote(
        canonicalize(
          `${filler}A sentence that was in the note once, rewritten.`,
        ),
        quote,
      ),
    ).toBeNull();
  });
});

describe("quoteAt", () => {
  it("keeps up to 32 characters of context either side", () => {
    const text = `${"a".repeat(50)} target words ${"b".repeat(50)}`;
    const start = text.indexOf("target");
    const quote = quoteAt(text, start, start + "target words".length);
    expect(quote.exact).toBe("target words");
    expect(quote.prefix).toHaveLength(32);
    expect(quote.suffix).toHaveLength(32);
  });
});

describe("the Markdown that holds a passage", () => {
  const source = [
    "# Findings",
    "",
    "Intro.",
    "",
    "- The **effect** held.",
    "- It held twice.",
    "",
    "> Quoted ++note++.",
    "",
    "Outro.",
  ].join("\n");

  function markdownFor(passage: string): string | null {
    const document = readerDocument(source);
    const start = document.text.indexOf(passage);
    return blocksMarkdown(source, document, start, start + passage.length);
  }

  it("takes whole lines, so list markers and marks come along", () => {
    expect(markdownFor("effect held.\nIt held")).toBe(
      "- The **effect** held.\n- It held twice.",
    );
  });

  it("keeps a quote's marker and Pond's own marks", () => {
    expect(markdownFor("Quoted note.")).toBe("> Quoted ++note++.");
  });

  it("finds nothing outside every block", () => {
    const document = readerDocument(source);
    expect(blocksMarkdown(source, document, 10_000, 10_010)).toBeNull();
  });
});
