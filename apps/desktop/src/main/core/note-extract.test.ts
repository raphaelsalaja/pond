import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths, saveDir } from "../paths";
import { appendToNote, extractNote, extractSteps } from "./note-extract";
import type { ExtractSteps } from "./note-extract";
import { addNoteFiles, writeNote } from "./note-file";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedNote(id: string, markdown: string): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
    })
    .run();
  await writeNote(id, { kind: "body", markdown });
}

async function row(id: string) {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.id, id)).get();
}

async function saveCount(): Promise<number> {
  const db = await getDb();
  return db.select().from(saves).all().length;
}

function noteText(id: string): string {
  return readFileSync(join(saveDir(id), "note.md"), "utf8");
}

function versions(id: string): Array<string> {
  try {
    return readdirSync(join(saveDir(id), "versions"));
  } catch {
    return [];
  }
}

describe.skipIf(!nativeSqliteAvailable())("Extract to New Note", () => {
  let directory = "";
  let notes = 0;
  let id = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-note-extract-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    await getDb();
  }, 30_000);

  beforeEach(() => {
    notes += 1;
    id = `source-${notes}`;
  });

  /** Real Save transactions leave Windows holding the closed Library's files, so there removal is best effort, as in the trash-ingest tests. */
  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
  });

  it("writes the blocks to a new untitled Note and keeps the source as a version", async () => {
    await seedNote(id, "Keep\n\nMove");

    const result = await extractNote({
      sourceId: id,
      markdown: "Move",
      assets: [],
    });

    if (!result.ok) throw new Error(result.error);
    expect(noteText(result.id)).toBe("Move\n");
    expect(await row(result.id)).toMatchObject({
      title: null,
      mediaType: "text",
      source: "local",
      description: "Move",
    });
    expect(noteText(id)).toBe("Keep\n\nMove\n");
    const kept = versions(id);
    expect(kept).toHaveLength(1);
    expect(
      readFileSync(join(saveDir(id), "versions", kept[0] ?? ""), "utf8"),
    ).toBe("Keep\n\nMove\n");
  });

  it("copies note-relative files once, rewrites only links whose path moved, and leaves the source's files alone", async () => {
    await seedNote(id, "Source");
    const image = Buffer.from("pasted image bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Pasted Image.png" }]);
    const nested = Buffer.from("nested spec bytes");
    mkdirSync(join(saveDir(id), "assets"), { recursive: true });
    writeFileSync(join(saveDir(id), "assets", "spec.pdf"), nested);

    const result = await extractNote({
      sourceId: id,
      markdown: [
        "![shot](pond-extract-t-0)",
        "Again ![shot](pond-extract-t-1)",
        "[spec.pdf](pond-extract-t-2)",
      ].join("\n\n"),
      assets: [
        {
          token: "pond-extract-t-0",
          href: "Pasted%20Image.png",
          path: "Pasted Image.png",
        },
        {
          token: "pond-extract-t-1",
          href: "./Pasted%20Image.png",
          path: "Pasted Image.png",
        },
        {
          token: "pond-extract-t-2",
          href: "./assets/spec.pdf",
          path: "assets/spec.pdf",
        },
      ],
    });

    if (!result.ok) throw new Error(result.error);
    expect(noteText(result.id)).toBe(
      [
        "![shot](Pasted%20Image.png)",
        "Again ![shot](./Pasted%20Image.png)",
        "[spec.pdf](spec.pdf)\n",
      ].join("\n\n"),
    );
    expect(readFileSync(join(saveDir(result.id), "Pasted Image.png"))).toEqual(
      image,
    );
    expect(readFileSync(join(saveDir(result.id), "spec.pdf"))).toEqual(nested);
    const target = await row(result.id);
    expect(target?.files.map((file) => file.path).sort()).toEqual([
      "Pasted Image.png",
      "note.md",
      "spec.pdf",
    ]);
    expect(readFileSync(join(saveDir(id), "Pasted Image.png"))).toEqual(image);
    expect(readFileSync(join(saveDir(id), "assets", "spec.pdf"))).toEqual(
      nested,
    );
  });

  it("makes nothing when a linked file can't be read", async () => {
    await seedNote(id, "Keep\n\n![gone](Gone.png)");
    const before = await saveCount();

    const result = await extractNote({
      sourceId: id,
      markdown: "![gone](pond-extract-t-0)",
      assets: [
        { token: "pond-extract-t-0", href: "Gone.png", path: "Gone.png" },
      ],
    });

    expect(result).toEqual({
      ok: false,
      error: "Pond couldn't read Gone.png. Nothing was moved.",
    });
    expect(await saveCount()).toBe(before);
    expect(versions(id)).toEqual([]);
  });

  it("never reads a file outside the source Note's folder", async () => {
    await seedNote(id, "Keep");
    await seedNote(`${id}-other`, "Private");
    const before = await saveCount();

    const result = await extractNote({
      sourceId: id,
      markdown: "[secret](pond-extract-t-0)",
      assets: [
        {
          token: "pond-extract-t-0",
          href: `../${id}-other/note.md`,
          path: `../${id}-other/note.md`,
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(await saveCount()).toBe(before);
  });

  it("removes the unfinished Note when its file can't be written", async () => {
    await seedNote(id, "Keep\n\nMove");
    const image = Buffer.from("image bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Shot.png" }]);
    const before = await saveCount();
    let made = "";
    const failing: ExtractSteps = {
      ...extractSteps,
      create: async () => {
        made = (await extractSteps.create()) ?? "";
        return made;
      },
      write: async () => false,
    };

    const result = await extractNote(
      {
        sourceId: id,
        markdown: "Move ![shot](pond-extract-t-0)",
        assets: [
          { token: "pond-extract-t-0", href: "Shot.png", path: "Shot.png" },
        ],
      },
      failing,
    );

    expect(result).toEqual({
      ok: false,
      error: "Couldn't make the new Note. Nothing was moved.",
    });
    expect(made).not.toBe("");
    expect(await row(made)).toBeUndefined();
    expect(await saveCount()).toBe(before);
    expect(noteText(id)).toBe("Keep\n\nMove\n");
    expect(readFileSync(join(saveDir(id), "Shot.png"))).toEqual(image);
  });

  it("appends blocks to an existing Note with copied files relinked", async () => {
    await seedNote(id, "Source");
    const target = `${id}-target`;
    await seedNote(target, "Target");
    const image = Buffer.from("pasted image bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Pasted Image.png" }]);

    const result = await appendToNote({
      sourceId: id,
      targetId: target,
      markdown: "![shot](pond-extract-t-0)",
      assets: [
        {
          token: "pond-extract-t-0",
          href: "Pasted%20Image.png",
          path: "Pasted Image.png",
        },
      ],
    });

    expect(result).toEqual({ ok: true, revision: expect.any(String) });
    expect(noteText(target)).toBe("Target\n\n![shot](Pasted%20Image.png)\n");
    expect(readFileSync(join(saveDir(target), "Pasted Image.png"))).toEqual(
      image,
    );
    expect(versions(id)).toHaveLength(1);
  });

  it("reuses an identical file the target already holds instead of copying it again", async () => {
    await seedNote(id, "Source");
    const target = `${id}-target`;
    await seedNote(target, "Target");
    const image = Buffer.from("same image bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Shot.png" }]);
    await addNoteFiles(target, [
      { bytes: image, filename: "Already There.png" },
    ]);
    const before = (await row(target))?.files.length;

    const result = await appendToNote({
      sourceId: id,
      targetId: target,
      markdown: "![shot](pond-extract-t-0)",
      assets: [
        { token: "pond-extract-t-0", href: "Shot.png", path: "Shot.png" },
      ],
    });

    expect(result.ok).toBe(true);
    expect((await row(target))?.files).toHaveLength(before ?? 0);
    expect(noteText(target)).toBe("Target\n\n![shot](Already%20There.png)\n");
  });

  it("refuses to append a Note to itself", async () => {
    await seedNote(id, "Source");

    const result = await appendToNote({
      sourceId: id,
      targetId: id,
      markdown: "Move",
      assets: [],
    });

    expect(result).toEqual({ ok: false, error: "This Note can't be changed." });
    expect(noteText(id)).toBe("Source\n");
  });

  it("refuses a Note that isn't in the Library", async () => {
    await seedNote(id, "Keep");
    const before = await saveCount();
    const result = await extractNote({
      sourceId: "missing-source",
      markdown: "Move",
      assets: [],
    });
    expect(result).toEqual({ ok: false, error: "This Note can't be changed." });
    expect(await saveCount()).toBe(before);
  });
});
