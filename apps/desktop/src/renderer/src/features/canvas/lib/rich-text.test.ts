import { describe, expect, it } from "vitest";
import { noteMarkdown } from "./rich-text";

describe("a sticky note's text as Markdown", () => {
  it("keeps plain text and its line breaks", () => {
    expect(noteMarkdown("Call the printer\nAsk about paper")).toBe(
      "Call the printer\nAsk about paper",
    );
  });

  it("decodes entities in plain text", () => {
    expect(noteMarkdown("Fish &amp; chips &lt;3")).toBe("Fish & chips <3");
  });

  it("turns bold, italic, and underline into Markdown marks", () => {
    expect(noteMarkdown("<b>Bold</b> and <i>italic</i> and <u>under</u>")).toBe(
      "**Bold** and *italic* and ++under++",
    );
  });

  it("turns lists into Markdown lists", () => {
    expect(
      noteMarkdown(
        "Plan<ul><li>Sketch</li><li>Print</li></ul><ol><li>One</li><li>Two</li></ol>",
      ),
    ).toBe("Plan\n- Sketch\n- Print\n\n1. One\n2. Two");
  });

  it("turns line breaks and paragraphs into new lines", () => {
    expect(noteMarkdown("<p><b>Title</b></p><p>Body<br>more</p>")).toBe(
      "**Title**\n\nBody\nmore",
    );
  });
});
