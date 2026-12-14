import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths, saveDir } from "../../paths";
import { addNoteFiles, writeNote } from "../note-file";
import { EXCERPTS_DIR, excerptFilesDir } from "./format";
import {
  createExcerpt,
  deleteExcerpt,
  listExcerptViews,
  undoDeleteExcerpt,
} from "./service";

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

async function seedNote(id: string, markdown: string): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      title: `Note ${id}`,
    })
    .run();
  await writeNote(id, { kind: "body", markdown });
}

describe.skipIf(!nativeSqliteAvailable())("Make Excerpt", () => {
  let directory = "";
  let library = "";
  let notes = 0;
  let id = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-excerpt-capture-"));
    library = join(directory, "Files.pond");
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(library);
    await getDb();
  }, 30_000);

  beforeEach(() => {
    notes += 1;
    id = `note-${notes}`;
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
  });

  it("keeps the blocks as they read, finds them in the Note and leaves the Note alone", async () => {
    await seedNote(id, "# Findings\n\nIntro.\n\nThe effect held.\n\nOutro.");
    const before = readFileSync(join(saveDir(id), "note.md"), "utf8");

    const result = await createExcerpt({
      sourceId: id,
      markdown: "The effect held.",
      assets: [],
      hint: 0.6,
    });

    if (!result.ok) throw new Error(result.error);
    const { excerpt, state, sourceTitle } = result.excerpt;
    expect(state).toBe("intact");
    expect(sourceTitle).toBe(`Note ${id}`);
    expect(excerpt).toMatchObject({
      kind: "text",
      source: id,
      body: "The effect held.",
      actor: "user",
      selector: {
        quote: { exact: "The effect held." },
        heading: "Findings",
      },
    });
    expect(readFileSync(join(saveDir(id), "note.md"), "utf8")).toBe(before);
    expect(existsSync(join(library, EXCERPTS_DIR, `${excerpt.id}.md`))).toBe(
      true,
    );
    expect(
      (await listExcerptViews({ sourceId: id })).map((view) => view.excerpt.id),
    ).toEqual([excerpt.id]);
  });

  it("copies linked images into the Excerpt and links them there", async () => {
    await seedNote(id, "Before\n\n![chart](Chart%20One.png)\n\nAfter");
    const image = Buffer.from("chart bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Chart One.png" }]);

    const result = await createExcerpt({
      sourceId: id,
      markdown: "![chart](pond-extract-a-0)\n\nAfter",
      assets: [
        {
          token: "pond-extract-a-0",
          href: "Chart%20One.png",
          path: "Chart One.png",
        },
      ],
      hint: 0.5,
    });

    if (!result.ok) throw new Error(result.error);
    const { excerpt } = result.excerpt;
    const folder = join(library, EXCERPTS_DIR, excerptFilesDir(excerpt.id));
    const [name] = readdirSync(folder);
    expect(name).toBe("01-Chart-One.png");
    expect(readFileSync(join(folder, name ?? ""))).toEqual(image);
    expect(excerpt.body).toBe(
      `![chart](${excerptFilesDir(excerpt.id)}/01-Chart-One.png)\n\nAfter`,
    );
    expect(readFileSync(join(saveDir(id), "Chart One.png"))).toEqual(image);
  });

  it("makes nothing when the blocks aren't in the saved Note", async () => {
    await seedNote(id, "Only this.");

    const result = await createExcerpt({
      sourceId: id,
      markdown: "Words the file never got.",
      assets: [],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "Couldn't find these blocks in the saved Note. Try again.",
    });
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);
  });

  it("makes nothing from blocks with no words to find them by", async () => {
    await seedNote(id, "![pic](pic.png)");
    await addNoteFiles(id, [
      { bytes: Buffer.from("pic"), filename: "pic.png" },
    ]);

    const result = await createExcerpt({
      sourceId: id,
      markdown: "![pic](pond-extract-c-0)",
      assets: [{ token: "pond-extract-c-0", href: "pic.png", path: "pic.png" }],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "An Excerpt finds its passage by its words. Include some text.",
    });
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);
  });

  it("makes nothing from a Note in the Trash", async () => {
    await seedNote(id, "Trashed words.");
    const db = await getDb();
    db.update(saves)
      .set({ deletedAt: new Date() })
      .where(eq(saves.id, id))
      .run();

    const result = await createExcerpt({
      sourceId: id,
      markdown: "Trashed words.",
      assets: [],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "This Note is no longer in the Library.",
    });
  });

  it("deletes an Excerpt with its images, and Undo puts both back once", async () => {
    await seedNote(id, "A picture.\n\n![pic](pic.png)");
    await addNoteFiles(id, [
      { bytes: Buffer.from("pic"), filename: "pic.png" },
    ]);
    const made = await createExcerpt({
      sourceId: id,
      markdown: "A picture.\n\n![pic](pond-extract-b-0)",
      assets: [{ token: "pond-extract-b-0", href: "pic.png", path: "pic.png" }],
      hint: 0,
    });
    if (!made.ok) throw new Error(made.error);
    const excerptId = made.excerpt.excerpt.id;
    const folder = join(library, EXCERPTS_DIR, excerptFilesDir(excerptId));

    const removed = await deleteExcerpt(excerptId);
    if (!removed.ok || !removed.token) throw new Error("not deleted");
    expect(existsSync(folder)).toBe(false);
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);

    const restored = await undoDeleteExcerpt(removed.token);
    expect(restored).toMatchObject({ ok: true });
    expect(readFileSync(join(folder, "01-pic.png"), "utf8")).toBe("pic");
    expect(await undoDeleteExcerpt(removed.token)).toEqual({
      ok: false,
      error: "That Excerpt can't be put back now.",
    });
  });
});
