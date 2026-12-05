import { describe, expect, it } from "vitest";
import {
  isMarkdownPath,
  joinNoteDocument,
  markdownTitle,
  splitNoteDocument,
} from "./note-document";

describe("splitNoteDocument", () => {
  it("keeps frontmatter out of the body and writes it back unchanged", () => {
    const source = "---\ntitle: Spec\ntags: [pond]\n---\n\nBody text\n";
    const document = splitNoteDocument(source, "Other");
    expect(document).toEqual({
      frontmatter: "---\ntitle: Spec\ntags: [pond]\n---\n\n",
      heading: false,
      body: "Body text",
    });
    expect(joinNoteDocument(document, "Other")).toBe(source);
    expect(joinNoteDocument({ ...document, body: "Edited" }, "Other")).toBe(
      "---\ntitle: Spec\ntags: [pond]\n---\n\nEdited\n",
    );
  });

  it("holds a leading heading that repeats the title and follows renames", () => {
    const document = splitNoteDocument(
      "# Release notes\n\nDraft.\n",
      "Release notes",
    );
    expect(document).toEqual({
      frontmatter: "",
      heading: true,
      body: "Draft.",
    });
    expect(joinNoteDocument(document, "Launch notes")).toBe(
      "# Launch notes\n\nDraft.\n",
    );
  });

  it("leaves a heading that differs from the title in the body", () => {
    expect(splitNoteDocument("# Other\n\nDraft.", "Release notes").body).toBe(
      "# Other\n\nDraft.",
    );
  });

  it("doesn't read a horizontal rule as frontmatter", () => {
    expect(splitNoteDocument("Intro\n\n---\n\nMore", null).frontmatter).toBe(
      "",
    );
  });

  it("writes an empty document as an empty file", () => {
    expect(
      joinNoteDocument({ frontmatter: "", heading: false, body: "" }, null),
    ).toBe("");
  });
});

describe("markdownTitle", () => {
  it("reads the first heading after frontmatter", () => {
    expect(markdownTitle("---\na: 1\n---\n# Spec\n\nText")).toBe("Spec");
    expect(markdownTitle("Text\n# Late")).toBeNull();
  });
});

it("recognizes Markdown paths", () => {
  expect(isMarkdownPath("note.md")).toBe(true);
  expect(isMarkdownPath("README.MARKDOWN")).toBe(true);
  expect(isMarkdownPath("data.json")).toBe(false);
});
