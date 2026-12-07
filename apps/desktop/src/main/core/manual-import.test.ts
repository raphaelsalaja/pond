import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EAGLE_SUPPORTED_EXTENSIONS } from "@shared/eagle-formats";
import { classifyLibraryFile } from "@shared/file-format";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyManualSave,
  importedPublishedAt,
  inspectImportPaths,
  keepNote,
  mediaTypeForImportedFiles,
  originalFileDate,
  storageKindForImport,
} from "./manual-import";

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("original file date", () => {
  const old = new Date("2014-03-09T12:00:00.000Z");

  it("keeps an old file's date as the Save's own date", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-file-date-"));
    roots.push(root);
    const path = join(root, "old-note.txt");
    await writeFile(path, "written long ago");
    await utimes(path, old, old);

    const { items } = await inspectImportPaths([path]);

    expect(items[0]?.originalDate?.getTime()).toBe(old.getTime());
    expect(
      importedPublishedAt({ importedFrom: "files" }, items)?.getTime(),
    ).toBe(old.getTime());
  });

  it("falls back to the modified time when there is no birth time", () => {
    expect(
      originalFileDate({ birthtimeMs: 0, mtimeMs: old.getTime() }),
    ).toEqual(old);
    expect(
      originalFileDate({ birthtimeMs: Date.now(), mtimeMs: old.getTime() }),
    ).toEqual(old);
    expect(originalFileDate({ birthtimeMs: 0, mtimeMs: 0 })).toBeNull();
  });

  it("uses the earliest file and leaves dates from other libraries alone", () => {
    const newer = new Date("2020-01-01T00:00:00.000Z");
    const items = [{ originalDate: newer }, { originalDate: old }, {}];
    expect(importedPublishedAt({ importedFrom: "watched-folder" }, items)).toBe(
      old,
    );
    expect(
      importedPublishedAt({ importedFrom: "eagle" }, items),
    ).toBeUndefined();
    expect(importedPublishedAt({}, items)).toBeUndefined();
    expect(
      importedPublishedAt({ importedFrom: "files", publishedAt: newer }, items),
    ).toBe(newer);
  });
});

describe("keepNote", () => {
  it("keeps leading and trailing whitespace", () => {
    expect(keepNote("  indented\n  code\n")).toBe("  indented\n  code\n");
  });

  it("treats a blank note as no note", () => {
    expect(keepNote(" \n\t")).toBeNull();
    expect(keepNote(undefined)).toBeNull();
  });
});

describe("storageKindForImport", () => {
  it("stores previewable images as image files", () => {
    expect(storageKindForImport(classifyLibraryFile("a.heic"))).toBe("image");
    expect(storageKindForImport(classifyLibraryFile("b.tiff"))).toBe("image");
    expect(storageKindForImport(classifyLibraryFile("song.m4a"))).toBe("audio");
    expect(storageKindForImport(classifyLibraryFile("paper.pdf"))).toBe(
      "document",
    );
    expect(storageKindForImport(classifyLibraryFile("face.woff2"))).toBe(
      "font",
    );
    expect(storageKindForImport(classifyLibraryFile("model.usdz"))).toBe(
      "file",
    );
    expect(storageKindForImport(classifyLibraryFile("layout.psd"))).toBe(
      "file",
    );
    expect(storageKindForImport(classifyLibraryFile("negative.cr3"))).toBe(
      "file",
    );
  });

  it.each([...EAGLE_SUPPORTED_EXTENSIONS])(
    "assigns a persistent storage role to Eagle-compatible .%s",
    (extension) => {
      expect(
        storageKindForImport(classifyLibraryFile(`asset.${extension}`)),
      ).toBeTruthy();
    },
  );
});

describe("mediaTypeForImportedFiles", () => {
  it("uses the majority type", () => {
    expect(
      mediaTypeForImportedFiles([
        classifyLibraryFile("one.mp3"),
        classifyLibraryFile("two.wav"),
        classifyLibraryFile("cover.jpg"),
      ]),
    ).toBe("audio");
  });

  it("uses a stable visual-first tie break for mixed Eagle items", () => {
    expect(
      mediaTypeForImportedFiles([
        classifyLibraryFile("paper.pdf"),
        classifyLibraryFile("cover.tiff"),
      ]),
    ).toBe("image");
  });
});

describe("classifyManualSave", () => {
  it("creates an empty text note when mediaType is text", () => {
    expect(
      classifyManualSave({
        hasFiles: false,
        hasUrl: false,
        onlyTextFiles: false,
        title: null,
        textBody: null,
        mediaType: "text",
        importedType: null,
      }),
    ).toEqual({ ok: true, isTextSave: true, mediaType: "text" });
  });

  it("rejects other empty imports", () => {
    expect(
      classifyManualSave({
        hasFiles: false,
        hasUrl: false,
        onlyTextFiles: false,
        title: null,
        textBody: null,
        importedType: null,
      }),
    ).toEqual({ ok: false, error: "empty_input" });
  });
});
