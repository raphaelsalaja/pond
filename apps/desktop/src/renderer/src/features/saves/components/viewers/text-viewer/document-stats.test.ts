import { describe, expect, it } from "vitest";
import { documentStats } from "./document-stats";

describe("documentStats", () => {
  it("counts words without Markdown punctuation", () => {
    expect(
      documentStats(
        "# Title\n\n- [ ] Review **charts**\n- [well-known](https://example.com)",
      ),
    ).toMatchObject({ words: 4, minutes: 1 });
  });

  it("reads an empty Note as nothing to read", () => {
    expect(documentStats("")).toEqual({ words: 0, characters: 0, minutes: 0 });
  });
});
