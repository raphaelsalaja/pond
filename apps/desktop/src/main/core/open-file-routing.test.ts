import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isMarkdownOpenPath,
  markdownDuplicateCandidates,
  pickNewestMarkdownDuplicate,
  saveIdFromLibraryPath,
} from "./open-file-routing";

const roots: Array<string> = [];

function libraryFixture() {
  const root = mkdtempSync(join(tmpdir(), "pond-open-routing-"));
  roots.push(root);
  const savesRoot = join(root, "items");
  const trashRoot = join(root, "trash");
  mkdirSync(savesRoot, { recursive: true });
  mkdirSync(trashRoot, { recursive: true });
  return { root, savesRoot, trashRoot };
}

function writeSaveFile(root: string, id: string, file = "note.md") {
  const directory = join(root, `${id}.info`);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, file);
  writeFileSync(path, "# Note");
  return path;
}

afterEach(() => {
  while (roots.length)
    rmSync(roots.pop() ?? "", { recursive: true, force: true });
});

describe("saveIdFromLibraryPath", () => {
  it("extracts a Save id from an items path and strips .info", () => {
    const { savesRoot, trashRoot } = libraryFixture();
    const path = writeSaveFile(savesRoot, "01J9Z7K2M4");
    expect(saveIdFromLibraryPath(path, savesRoot, trashRoot)).toEqual({
      id: "01J9Z7K2M4",
      trashed: false,
    });
  });

  it("detects Saves inside trash", () => {
    const { savesRoot, trashRoot } = libraryFixture();
    const path = writeSaveFile(trashRoot, "01J9Z7K2M5");
    expect(saveIdFromLibraryPath(path, savesRoot, trashRoot)).toEqual({
      id: "01J9Z7K2M5",
      trashed: true,
    });
  });

  it("rejects symlink escapes outside the Library", () => {
    const { root, savesRoot, trashRoot } = libraryFixture();
    const outside = join(root, "outside.md");
    writeFileSync(outside, "# Outside");
    const directory = join(savesRoot, "01J9Z7K2M6.info");
    mkdirSync(directory, { recursive: true });
    symlinkSync(outside, join(directory, "linked.md"));
    expect(
      saveIdFromLibraryPath(join(directory, "linked.md"), savesRoot, trashRoot),
    ).toBeNull();
  });

  it("rejects dot-dot escapes and non-Library paths", () => {
    const { root, savesRoot, trashRoot } = libraryFixture();
    const outside = join(root, "outside.md");
    writeFileSync(outside, "# Outside");
    expect(
      saveIdFromLibraryPath(
        join(savesRoot, "01J9Z7K2M7.info", "..", "..", "outside.md"),
        savesRoot,
        trashRoot,
      ),
    ).toBeNull();
    expect(saveIdFromLibraryPath(outside, savesRoot, trashRoot)).toBeNull();
  });
});

describe("isMarkdownOpenPath", () => {
  it("matches Markdown extensions case-insensitively", () => {
    expect(isMarkdownOpenPath("/tmp/note.md")).toBe(true);
    expect(isMarkdownOpenPath("/tmp/note.MARKDOWN")).toBe(true);
    expect(isMarkdownOpenPath("/tmp/note.txt")).toBe(false);
    expect(isMarkdownOpenPath("/tmp/md")).toBe(false);
  });
});

describe("markdown duplicate picking", () => {
  const hash = "a".repeat(64);
  const file = { kind: "original", path: "note.md", sha256: hash, size: 10 };

  it("matches only non-auxiliary Markdown files with the same sha256", () => {
    const candidates = markdownDuplicateCandidates(
      [
        { id: "match", createdAt: 1, files: [file] },
        {
          id: "wrong-hash",
          createdAt: 1,
          files: [{ ...file, sha256: "b".repeat(64) }],
        },
        {
          id: "auxiliary",
          createdAt: 1,
          files: [{ ...file, kind: "thumbnail" }],
        },
        {
          id: "wrong-extension",
          createdAt: 1,
          files: [{ ...file, path: "note.txt" }],
        },
      ],
      hash,
    );
    expect(candidates.map((candidate) => candidate.id)).toEqual(["match"]);
  });

  it("orders by updatedAt descending", () => {
    const newest = { id: "c", updatedAt: 30, createdAt: 3, files: [file] };
    const older = { id: "a", updatedAt: 20, createdAt: 1, files: [file] };
    expect(pickNewestMarkdownDuplicate([older, newest])?.id).toBe("c");
  });

  it("breaks updatedAt ties by older createdAt, then smaller id", () => {
    const olderCreation = {
      id: "z",
      updatedAt: 20,
      createdAt: 1,
      files: [file],
    };
    const newerCreation = {
      id: "a",
      updatedAt: 20,
      createdAt: 2,
      files: [file],
    };
    expect(
      pickNewestMarkdownDuplicate([newerCreation, olderCreation])?.id,
    ).toBe("z");
    const smallerId = { id: "b", updatedAt: 20, createdAt: 1, files: [file] };
    expect(pickNewestMarkdownDuplicate([olderCreation, smallerId])?.id).toBe(
      "b",
    );
  });
});
