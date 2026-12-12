import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  SAVE_EMBEDDING_CHAR_LIMIT,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import {
  EMBEDDING_INPUT_FIELDS,
  embeddingInputFingerprint,
  saveEmbeddingInputText,
  withEmbeddingInputCheck,
} from "./embedding-input";
import { carousel } from "./split-save.fixtures";

/** Every embedded field set, so the pinned text below shows each one. */
function fullSave(overrides: Partial<Save> = {}): Save {
  return carousel({
    title: "title value",
    description: "description value",
    notes: "notes value",
    author: "author value",
    tags: ["ceramic", "glaze"],
    caption: "caption value",
    ocrText: "ocrText value",
    transcript: "transcript value",
    embeddingInput: null,
    ...overrides,
  });
}

function embedded(overrides: Partial<Save> = {}): Save {
  const save = fullSave({ ocrText: null, ...overrides });
  return { ...save, embeddingInput: embeddingInputFingerprint(save) };
}

/**
 * The exact text each preprocessing version embeds for `fullSave()`. Add a row for a new
 * version, never edit one: text built differently under the same version leaves every
 * existing vector in place, because only a new version re-embeds the whole Library.
 */
const INPUT_TEXT_BY_VERSION = new Map([
  [
    "document:768:4",
    "title: title value | text: description value — notes value — author value — ceramic glaze — caption value — ocrText value — transcript value",
  ],
]);

describe("text embedding input", () => {
  it("reads exactly the fields that clear a stale vector", () => {
    const base = fullSave();
    const read = Object.keys(getTableColumns(saves)).filter((key) => {
      const probe = fullSave({ [key]: key === "tags" ? ["probe"] : "probe" });
      return (
        embeddingInputFingerprint(probe) !== embeddingInputFingerprint(base)
      );
    });
    expect(read.sort()).toEqual([...EMBEDDING_INPUT_FIELDS].sort());
  });

  it("changes the preprocessing version whenever the embedded text changes", () => {
    const version = textEmbeddingVersion().split(":").slice(-3).join(":");
    expect(INPUT_TEXT_BY_VERSION.get(version)).toBe(
      saveEmbeddingInputText(fullSave()),
    );
  });
});

describe("withEmbeddingInputCheck", () => {
  it("clears the recorded input when OCR finds new text", () => {
    expect(
      withEmbeddingInputCheck(embedded(), { ocrText: "TOTAL 12.50" }),
    ).toEqual({ ocrText: "TOTAL 12.50", embeddingInput: null });
  });

  it("clears it for a new caption, transcript or user edit", () => {
    for (const patch of [
      { caption: "a blue bowl" },
      { transcript: "hello there" },
      { notes: "kiln 3" },
      { tags: ["ceramic"] },
    ]) {
      expect(withEmbeddingInputCheck(embedded(), patch)).toEqual({
        ...patch,
        embeddingInput: null,
      });
    }
  });

  it("keeps the vector when OCR runs again and reads the same text", () => {
    const save = embedded({ ocrText: "TOTAL 12.50" });
    const patch = { ocrText: "TOTAL 12.50", ocrModel: "florence:v3" };
    expect(withEmbeddingInputCheck(save, patch)).toBe(patch);
  });

  it("keeps the vector when the change is past what the embedder reads", () => {
    const long = "word ".repeat(SAVE_EMBEDDING_CHAR_LIMIT);
    const save = embedded({ caption: null, transcript: null, ocrText: long });
    const patch = { ocrText: `${long} more` };
    expect(withEmbeddingInputCheck(save, patch)).toBe(patch);
  });

  it("leaves patches that touch no embedded field alone", () => {
    const patch = { rating: 4, ocrModel: "florence:v3" };
    expect(withEmbeddingInputCheck(embedded(), patch)).toBe(patch);
  });

  it("leaves a Save with no recorded input alone, since it is embedded again anyway", () => {
    const patch = { ocrText: "TOTAL 12.50" };
    expect(withEmbeddingInputCheck(fullSave(), patch)).toBe(patch);
  });
});
