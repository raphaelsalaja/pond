import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths, saveDir } from "../paths";
import { addNoteFiles, readNote, retitleNote, writeNote } from "./note-file";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedNote(
  id: string,
  values: { title?: string; description?: string } = {},
): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      title: values.title ?? null,
      description: values.description ?? null,
    })
    .run();
}

async function row(id: string) {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.id, id)).get();
}

function noteText(id: string): string {
  return readFileSync(join(saveDir(id), "note.md"), "utf8");
}

describe.skipIf(!nativeSqliteAvailable())("Note files", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-note-file-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("gives a Note a Markdown file on its first edit and mirrors the text for search", async () => {
    await seedNote("note");
    expect(await writeNote("note", { kind: "body", markdown: "" })).toEqual({
      ok: true,
    });
    expect((await row("note"))?.files).toEqual([]);

    await writeNote("note", { kind: "body", markdown: "# Plan\n\n- [ ] Ship" });

    expect(noteText("note")).toBe("# Plan\n\n- [ ] Ship\n");
    const saved = await row("note");
    expect(saved?.description).toBe("# Plan\n\n- [ ] Ship");
    expect(saved?.files).toMatchObject([
      { kind: "text_file", path: "note.md", mimeType: "text/markdown" },
    ]);
  });

  it("keeps frontmatter in the file when the body is edited", async () => {
    await seedNote("note");
    await writeNote("note", {
      kind: "source",
      source: "---\ntags: [pond]\n---\n\nFirst",
    });
    expect((await row("note"))?.description).toBe("First");

    await writeNote("note", { kind: "body", markdown: "Edited" });

    expect(noteText("note")).toBe("---\ntags: [pond]\n---\n\nEdited\n");
    expect(await readNote("note")).toEqual({
      markdown: "Edited",
      frontmatter: "---\ntags: [pond]\n---\n\n",
      path: "note.md",
    });
  });

  it("takes an edit made in another app and updates the Save", async () => {
    await seedNote("note");
    await writeNote("note", { kind: "body", markdown: "Inside Pond" });
    writeFileSync(join(saveDir("note"), "note.md"), "Outside Pond\n");

    expect((await readNote("note"))?.markdown).toBe("Outside Pond");
    const saved = await row("note");
    expect(saved?.description).toBe("Outside Pond");
    expect(saved?.files[0]?.size).toBe("Outside Pond\n".length);
  });

  it("stamps when a Note was last edited, in Pond or in another app, and not when it is only read", async () => {
    await seedNote("note");
    expect((await row("note"))?.editedAt).toBeNull();

    await writeNote("note", { kind: "body", markdown: "First" });
    const first = (await row("note"))?.editedAt?.getTime() ?? 0;
    expect(first).toBeGreaterThan(0);

    const db = await getDb();
    db.update(saves)
      .set({ editedAt: new Date(1) })
      .where(eq(saves.id, "note"))
      .run();
    await readNote("note");
    expect((await row("note"))?.editedAt?.getTime()).toBe(1);

    writeFileSync(join(saveDir("note"), "note.md"), "Outside Pond\n");
    await readNote("note");
    expect((await row("note"))?.editedAt?.getTime()).toBeGreaterThan(1);
  });

  it("brings an imported file's description in line with the file without rewriting it", async () => {
    await seedNote("note", { title: "Spec" });
    await writeNote("note", {
      kind: "source",
      source: "---\nstatus: draft\n---\n# Spec\n\nBody",
    });
    const before = noteText("note");
    const db = await getDb();
    db.update(saves)
      .set({ description: "---\nstatus: draft\n---\n# Spec\n\nBody" })
      .where(eq(saves.id, "note"))
      .run();

    expect((await readNote("note"))?.markdown).toBe("Body");
    expect((await row("note"))?.description).toBe("Body");
    expect(noteText("note")).toBe(before);
  });

  it("moves a heading that repeated the title along with a rename", async () => {
    await seedNote("note", { title: "Old" });
    await writeNote("note", { kind: "source", source: "# Old\n\nBody" });
    expect((await readNote("note"))?.markdown).toBe("Body");

    const db = await getDb();
    db.update(saves).set({ title: "New" }).where(eq(saves.id, "note")).run();
    await retitleNote("note", "Old");

    expect(noteText("note")).toBe("# New\n\nBody\n");
  });

  it("stores a pasted image beside the Note and links the same file again instead of copying it twice", async () => {
    await seedNote("note");
    const image = Buffer.from("not really a png");

    const first = await addNoteFiles("note", [
      { bytes: image, filename: "Pasted Image.png" },
    ]);
    const second = await addNoteFiles("note", [
      { bytes: image, filename: "Pasted Image.png" },
    ]);

    expect(first).toEqual({
      ok: true,
      files: [
        { path: "Pasted Image.png", name: "Pasted Image.png", image: true },
      ],
    });
    expect(second).toEqual(first);
    expect(readFileSync(join(saveDir("note"), "Pasted Image.png"))).toEqual(
      image,
    );
    const saved = await row("note");
    expect(saved?.mediaType).toBe("text");
    expect(saved?.files).toHaveLength(1);
  });
});
