import { PreTrainedTokenizer } from "@huggingface/transformers";
import { describe, expect, it } from "vitest";
import { compileTokenizer, openTokenizer } from "./tokenizer";
import { ADDED, LETTERS, MERGES, tokenizerJson } from "./tokenizer.fixtures";

function seededTexts(count: number): Array<string> {
  const pieces = [...LETTERS, ...ADDED, " ", "  ", "z", "ß", "🦆", "\u0301"];
  let state = 7;
  const next = (limit: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % limit;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: next(24) }, () => pieces[next(pieces.length)]).join(
      "",
    ),
  );
}

function openCompiled(json: string) {
  const tokenizer = openTokenizer(compileTokenizer(json));
  if (!tokenizer) throw new Error("the compiled tokenizer did not open");
  return tokenizer;
}

describe("compact tokenizer", () => {
  it("gives the same tokens as the library's tokenizer", () => {
    const json = tokenizerJson();
    const library = new PreTrainedTokenizer(json, {
      tokenizer_class: "GemmaTokenizer",
    });
    const compact = openCompiled(JSON.stringify(json));

    for (const text of ["", " ", "abcabc", "a  bcc", ...seededTexts(3000)]) {
      expect(compact.encode(text), JSON.stringify(text)).toEqual(
        library.encode(text),
      );
    }
  });

  it("doesn't open a file that is cut short or damaged", () => {
    const compiled = compileTokenizer(JSON.stringify(tokenizerJson()));
    const damaged = compiled.slice();
    damaged.fill(0, damaged.length >> 1, (damaged.length >> 1) + 64);

    expect(openTokenizer(compiled)).not.toBeNull();
    expect(openTokenizer(new Uint8Array(0))).toBeNull();
    expect(openTokenizer(compiled.slice(0, 16))).toBeNull();
    expect(openTokenizer(compiled.slice(0, -4))).toBeNull();
    expect(openTokenizer(damaged)).toBeNull();
  });

  it("refuses a tokenizer whose merges it could not follow", () => {
    const json = tokenizerJson();
    json.model.merges = [...MERGES, ["a", "missing"]];

    expect(() => compileTokenizer(JSON.stringify(json))).toThrow(
      'tokenizer has no token "missing"',
    );
  });
});
