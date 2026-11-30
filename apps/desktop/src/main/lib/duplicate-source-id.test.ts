import { describe, expect, it } from "vitest";
import {
  canonicalSourceId,
  duplicateSourceId,
  isDuplicateSourceId,
} from "./duplicate-source-id";
import { infoDocFromSave } from "./library-format";

describe("Duplicate Source IDs", () => {
  it("reads the post's Source ID back from a Duplicate's index key", () => {
    const stored = duplicateSourceId("https://example.com/a#b", "save-2");
    expect(isDuplicateSourceId(stored)).toBe(true);
    expect(canonicalSourceId(stored)).toBe("https://example.com/a#b");
    expect(canonicalSourceId("1900")).toBe("1900");
    expect(isDuplicateSourceId("1900")).toBe(false);
  });

  it("writes the post's real Source ID to the Library on disk", () => {
    const info = infoDocFromSave(
      {
        id: "save-2",
        source: "twitter",
        sourceId: duplicateSourceId("1900", "save-2"),
        url: "https://x.com/pond/status/1900",
      },
      [],
    );
    expect(info.sourceId).toBe("1900");
  });
});
