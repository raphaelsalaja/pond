import { describe, expect, it } from "vitest";
import { exportSavesAsWebp } from "./export-webp";
import type { WebpExportDeps } from "./export-webp";

function deps(
  sources: Record<string, string | null>,
  overrides: Partial<WebpExportDeps> = {},
) {
  const written: Array<string> = [];
  let asked = 0;
  const value: WebpExportDeps = {
    resolveSource: async (id) => sources[id] ?? null,
    pickFolder: async () => {
      asked += 1;
      return "/exports";
    },
    convert: async (path) => {
      if (path.endsWith(".md")) throw new Error("unsupported image format");
      return Buffer.from(path);
    },
    write: async (_dir, name) => {
      written.push(name);
    },
    ...overrides,
  };
  return { value, written, asked: () => asked };
}

describe("exportSavesAsWebp", () => {
  it("refuses a Note before asking for a folder", async () => {
    const fixture = deps({ note: null });
    expect(await exportSavesAsWebp(["note"], fixture.value)).toEqual({
      ok: false,
      error: "This Save has no image to export as WebP.",
    });
    expect(fixture.asked()).toBe(0);
    expect(fixture.written).toEqual([]);
  });

  it("reports a failure when nothing could be converted", async () => {
    const fixture = deps({ text: "/library/text/readme.md" });
    expect(await exportSavesAsWebp(["text"], fixture.value)).toEqual({
      ok: false,
      error: "Couldn't export this image as WebP.",
    });
    expect(fixture.written).toEqual([]);
  });

  it("counts exported, failed and skipped Saves", async () => {
    const fixture = deps({
      photo: "/library/photo/photo.jpg",
      broken: "/library/broken/broken.md",
      note: null,
    });
    expect(
      await exportSavesAsWebp(["photo", "broken", "note"], fixture.value),
    ).toEqual({
      ok: true,
      exported: 1,
      failed: 1,
      skipped: 1,
      dir: "/exports",
    });
    expect(fixture.written).toEqual(["photo.webp"]);
  });

  it("passes a cancelled folder pick through", async () => {
    const fixture = deps(
      { photo: "/library/photo/photo.jpg" },
      { pickFolder: async () => null },
    );
    expect(await exportSavesAsWebp(["photo"], fixture.value)).toEqual({
      ok: false,
      reason: "cancelled",
    });
  });
});
