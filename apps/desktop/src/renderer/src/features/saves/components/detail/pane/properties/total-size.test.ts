import { totalSize } from "@shared/selection-summary";
import { describe, expect, it } from "vitest";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import type { Save } from "@/features/saves/types";

function save(partial: Partial<Save>): Save {
  const value = normalise(
    SavePatchSchema.parse({
      id: "s",
      source: "local",
      sourceId: "s",
      url: "pond:local/s",
      files: [],
      tags: [],
      ...partial,
    }),
  );
  if (!value) throw new Error("Fixture must produce a save");
  return value;
}

describe("totalSize", () => {
  it("leaves Pond's text covers out of a Note's size", () => {
    expect(
      totalSize(
        save({
          mediaType: "text",
          description: "Hello",
          files: [
            {
              kind: "thumbnail",
              path: "thumbnail.png",
              size: 200_000,
              sha256: "a",
            },
            {
              kind: "thumbnail_dark",
              path: "thumbnail-dark.png",
              size: 180_000,
              sha256: "b",
            },
          ],
        }),
      ),
    ).toBe(5);
  });

  it("counts a Note's Markdown file", () => {
    expect(
      totalSize(
        save({
          mediaType: "text",
          description: "Hello",
          files: [
            { kind: "text_file", path: "note.md", size: 6, sha256: "c" },
            {
              kind: "thumbnail",
              path: "thumbnail.png",
              size: 200_000,
              sha256: "a",
            },
          ],
        }),
      ),
    ).toBe(6);
  });
});
