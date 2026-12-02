import { createHash } from "node:crypto";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  insideSaveDir,
  mergeSaveFiles,
  persistWriteFile,
  uniqueFilename,
  untrackedNames,
} from "./apply";

const temporaryDirectories: Array<string> = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "pond-apply-file-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("persistWriteFile", () => {
  it("copies a source path and computes its size and SHA-256", async () => {
    const directory = await temporaryDirectory();
    const sourcePath = join(directory, "source.bin");
    const targetPath = join(directory, "saved.bin");
    const contents = Buffer.from("a source-backed file");
    await writeFile(sourcePath, contents);

    const result = await persistWriteFile(
      {
        kind: "other",
        filename: "saved.bin",
        sourcePath,
      },
      targetPath,
    );

    expect(result).toEqual({
      size: contents.byteLength,
      sha256: createHash("sha256").update(contents).digest("hex"),
    });
    expect(await readFile(targetPath)).toEqual(contents);
    expect((await stat(sourcePath)).size).toBe(contents.byteLength);
  });

  it("keeps the SHA-256 a download took while streaming instead of reading the file again", async () => {
    const directory = await temporaryDirectory();
    const sourcePath = join(directory, "download-0");
    const targetPath = join(directory, "saved.bin");
    const contents = Buffer.from("streamed to disk");
    await writeFile(sourcePath, contents);
    const streamed = "a".repeat(64);

    const result = await persistWriteFile(
      {
        kind: "video",
        filename: "video-1.mp4",
        sourcePath,
        size: contents.byteLength,
        sha256: streamed,
      },
      targetPath,
    );

    expect(result).toEqual({ size: contents.byteLength, sha256: streamed });
    expect(await readFile(targetPath)).toEqual(contents);
  });

  it("hashes the file again when it no longer has the size the download recorded", async () => {
    const directory = await temporaryDirectory();
    const sourcePath = join(directory, "download-0");
    const targetPath = join(directory, "saved.bin");
    const contents = Buffer.from("rewritten after download");
    await writeFile(sourcePath, contents);

    const result = await persistWriteFile(
      {
        kind: "video",
        filename: "video-1.mp4",
        sourcePath,
        size: 3,
        sha256: "a".repeat(64),
      },
      targetPath,
    );

    expect(result).toEqual({
      size: contents.byteLength,
      sha256: createHash("sha256").update(contents).digest("hex"),
    });
  });

  it("keeps byte-backed callers compatible", async () => {
    const directory = await temporaryDirectory();
    const targetPath = join(directory, "saved.bin");

    const result = await persistWriteFile(
      {
        kind: "other",
        filename: "saved.bin",
        bytes: Buffer.from("bytes"),
      },
      targetPath,
    );

    expect(result?.size).toBe(5);
    expect(await readFile(targetPath, "utf8")).toBe("bytes");
  });

  it("does not retain an empty copied output", async () => {
    const directory = await temporaryDirectory();
    const sourcePath = join(directory, "empty.bin");
    const targetPath = join(directory, "saved.bin");
    await writeFile(sourcePath, "");

    expect(
      await persistWriteFile(
        { kind: "other", filename: "saved.bin", sourcePath },
        targetPath,
      ),
    ).toBeNull();
    await expect(stat(targetPath)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("mergeSaveFiles", () => {
  const original = {
    kind: "file",
    path: "original.pdf",
    sha256: "original",
    size: 10,
  };
  const thumbnail = {
    kind: "custom_thumbnail",
    path: "thumbnail.png",
    sha256: "thumbnail",
    size: 5,
  };

  it("clears a replaced kind even when no new file is written", () => {
    expect(
      mergeSaveFiles([original, thumbnail], [], "custom_thumbnail"),
    ).toEqual([original]);
  });

  it("replaces one kind without disturbing original files", () => {
    const next = { ...thumbnail, path: "next.png", sha256: "next" };
    expect(
      mergeSaveFiles([original, thumbnail], [next], "custom_thumbnail"),
    ).toEqual([original, next]);
  });
});

function savedFile(path: string) {
  return { kind: "image", path, sha256: "0", size: 1 };
}

describe("uniqueFilename", () => {
  it("keeps a direct file off the names Pond writes into a Save folder", () => {
    expect(uniqueFilename("info.json", "text_file", [], [])).toBe(
      "info-1.json",
    );
    expect(uniqueFilename("Source.JSON", "text_file", [], [])).toBe(
      "Source-1.JSON",
    );
    expect(uniqueFilename("enrichment.json", "file", [], [])).toBe(
      "enrichment-1.json",
    );
    expect(uniqueFilename("article.html", "text_file", [], [])).toBe(
      "article-1.html",
    );
  });

  it("never lets a Save's own file pose as its Thumbnail", () => {
    expect(uniqueFilename("cover_thumbnail.png", "image", [], [])).toBe(
      "cover_thumbnail-1.png",
    );
    expect(uniqueFilename("thumbnail.png", "image", [], [])).toBe(
      "thumbnail-1.png",
    );
  });

  it("lets auxiliary files keep the fixed names Pond gives them", () => {
    expect(uniqueFilename("thumbnail.png", "thumbnail", [], [])).toBe(
      "thumbnail.png",
    );
    expect(uniqueFilename("article.html", "article", [], [])).toBe(
      "article.html",
    );
  });

  it("treats names that differ only in case as the same file", () => {
    expect(
      uniqueFilename("Report.PDF", "document", [savedFile("report.pdf")], []),
    ).toBe("Report-1.PDF");
  });

  it("steps around a file on disk that no SaveFile records", () => {
    expect(
      uniqueFilename(
        "page.warc",
        "file",
        [],
        [],
        new Set(["page.warc", "page-1.warc"]),
      ),
    ).toBe("page-2.warc");
  });

  it("keeps the name of a file it replaces", () => {
    expect(uniqueFilename("image-1.jpg", "image", [], [])).toBe("image-1.jpg");
  });
});

describe("untrackedNames", () => {
  it("lists files on disk that no SaveFile records, in lowercase", async () => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, "info.json"), "{}");
    await writeFile(join(directory, "Image-1.jpg"), "x");
    const names = await untrackedNames(directory, [
      { kind: "image", path: "image-1.jpg", sha256: "0", size: 1 },
    ]);
    expect([...names]).toEqual(["info.json"]);
  });

  it("reads a folder that does not exist yet as empty", async () => {
    const directory = await temporaryDirectory();
    expect((await untrackedNames(join(directory, "missing"), [])).size).toBe(0);
  });
});

describe("insideSaveDir", () => {
  it("resolves a name inside the Save folder", () => {
    expect(insideSaveDir("/library/saves/a", "report.pdf")).toBe(
      resolve("/library/saves/a", "report.pdf"),
    );
    expect(insideSaveDir("/library/saves/a", "assets/report.pdf")).toBe(
      resolve("/library/saves/a", "assets/report.pdf"),
    );
  });

  it("refuses a name that leaves the Save folder", () => {
    expect(() => insideSaveDir("/library/saves/a", "../b/info.json")).toThrow(
      "escapes its folder",
    );
    expect(() => insideSaveDir("/library/saves/a", "/etc/hosts")).toThrow(
      "escapes its folder",
    );
    expect(() => insideSaveDir("/library/saves/a", "..")).toThrow(
      "escapes its folder",
    );
  });
});
