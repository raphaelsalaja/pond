import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { SaveFile } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { loadSharp } from "../../lib/sharp";
import { invalidatePaths, resolvePaths, saveDir } from "../../paths";
import { EXCERPTS_DIR, excerptFilesDir } from "./format";
import { escapeMarkdown, spokenBetween } from "./media-capture";
import { createExcerptFromFile, excerptView } from "./service";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron || process.env.POND_REQUIRE_NATIVE === "1") {
      throw error;
    }
    return false;
  }
}

function fileRow(path: string, bytes: Uint8Array, mimeType: string): SaveFile {
  return {
    kind: "original",
    path,
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mimeType,
  };
}

async function seedSave(
  id: string,
  files: Array<{ path: string; bytes: Uint8Array; mimeType: string }>,
  transcript: string | null = null,
): Promise<void> {
  mkdirSync(saveDir(id), { recursive: true });
  for (const file of files)
    writeFileSync(join(saveDir(id), file.path), file.bytes);
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      title: `Save ${id}`,
      transcript,
      files: files.map((file) => fileRow(file.path, file.bytes, file.mimeType)),
    })
    .run();
}

describe("escapeMarkdown", () => {
  it("keeps kept text from reading as formatting", () => {
    expect(escapeMarkdown("# 1. *Bold* [link] a_b")).toBe(
      String.raw`\# 1. \*Bold\* \[link\] a\_b`,
    );
    expect(escapeMarkdown("1. First")).toBe(String.raw`1\. First`);
  });
});

describe.skipIf(!nativeSqliteAvailable())("Excerpts of files", () => {
  let directory = "";
  let library = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-excerpt-media-"));
    library = join(directory, "Files.pond");
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(library);
    await getDb();
  }, 30_000);

  afterAll(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  /** Electron's own sharp binaries can crash on Linux, so the image crop runs everywhere else. */
  it.skipIf(process.platform === "linux" && Boolean(process.versions.electron))(
    "keeps a region of an image as a cropped copy, and counts a replaced image as changed",
    async () => {
      const sharp = await loadSharp();
      const png = await sharp({
        create: { width: 40, height: 20, channels: 3, background: "red" },
      })
        .png()
        .toBuffer();
      await seedSave("image", [
        { path: "photo.png", bytes: png, mimeType: "image/png" },
      ]);

      const made = await createExcerptFromFile({
        kind: "image-region",
        sourceId: "image",
        asset: "photo.png",
        rect: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        frameIndex: 0,
      });
      if (!made.ok) throw new Error(made.error);
      const { excerpt } = made.excerpt;
      expect(made.excerpt.state).toBe("intact");
      expect(excerpt.body).toBe(
        `![Region](${excerptFilesDir(excerpt.id)}/01-region.png)`,
      );
      const crop = await sharp(
        readFileSync(
          join(
            library,
            EXCERPTS_DIR,
            excerptFilesDir(excerpt.id),
            "01-region.png",
          ),
        ),
      ).metadata();
      expect([crop.width, crop.height]).toEqual([20, 10]);

      const db = await getDb();
      db.update(saves)
        .set({
          files: [fileRow("photo.png", Buffer.from("replaced"), "image/png")],
        })
        .where(eq(saves.id, "image"))
        .run();
      expect((await excerptView(excerpt.id))?.state).toBe("changed");
    },
  );

  it("keeps selected PDF text and a drawn PDF region with the words inside it", async () => {
    const pdf = Buffer.from("%PDF-1.4 not really drawn");
    await seedSave("paper", [
      { path: "paper.pdf", bytes: pdf, mimeType: "application/pdf" },
    ]);
    const text = await createExcerptFromFile({
      kind: "pdf-text",
      sourceId: "paper",
      asset: "paper.pdf",
      page: 3,
      quote: { exact: "The *effect* held.", prefix: "", suffix: "" },
      position: { start: 10, end: 28 },
    });
    if (!text.ok) throw new Error(text.error);
    expect(text.excerpt).toMatchObject({
      state: "intact",
      excerpt: {
        kind: "pdf-text",
        body: String.raw`The \*effect\* held.`,
        selector: { page: 3 },
      },
    });

    const region = await createExcerptFromFile({
      kind: "pdf-region",
      sourceId: "paper",
      asset: "paper.pdf",
      page: 2,
      rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.2 },
      text: "Figure 2",
      png: new Uint8Array([1, 2, 3]),
    });
    if (!region.ok) throw new Error(region.error);
    const { id } = region.excerpt.excerpt;
    expect(region.excerpt.excerpt.body).toBe(
      `![Page 2](${excerptFilesDir(id)}/01-page-2.png)\n\nFigure 2`,
    );

    expect(
      await createExcerptFromFile({
        kind: "image-region",
        sourceId: "paper",
        asset: "paper.pdf",
        rect: { x: 0, y: 0, w: 1, h: 1 },
        frameIndex: 0,
      }),
    ).toEqual({
      ok: false,
      error: "This file can't hold that kind of Excerpt.",
    });
  });

  it("keeps what is said in a stretch of audio, from its subtitles", async () => {
    const subtitles =
      "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nFirst line.\n\n00:00:05.000 --> 00:00:09.000\nSecond line.\n\n00:00:20.000 --> 00:00:24.000\nLater line.\n";
    await seedSave("talk", [
      { path: "talk.m4a", bytes: Buffer.from("audio"), mimeType: "audio/mp4" },
      { path: "talk.vtt", bytes: Buffer.from(subtitles), mimeType: "text/vtt" },
    ]);
    const made = await createExcerptFromFile({
      kind: "time-span",
      sourceId: "talk",
      asset: "talk.m4a",
      start: 3,
      end: 10,
    });
    if (!made.ok) throw new Error(made.error);
    expect(made.excerpt.excerpt).toMatchObject({
      kind: "time-span",
      body: "First line. Second line.",
      selector: { start: 3, end: 10 },
    });
  });

  it("falls back to the transcript's timestamped paragraphs", async () => {
    expect(
      await spokenBetween(
        "none",
        [],
        "0:00 Opening words.\n\n0:30 Middle words.\n\n1:00 Closing words.",
        35,
        50,
      ),
    ).toBe("Middle words.");
  });
});
