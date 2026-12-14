import {
  existsSync,
  mkdtempSync,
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
import {
  addNoteFiles,
  appendNote,
  readNote,
  retitleNote,
  writeNote,
} from "./note-file";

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
  let notes = 0;
  /** Each test seeds its own Note, so they share one Library. */
  let id = "";

  /** Creating a Library index on disk is most of this file's work, and a busy Windows CI runner stretches it to seconds, so it happens once. */
  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-note-file-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    await getDb();
  }, 30_000);

  beforeEach(() => {
    notes += 1;
    id = `note-${notes}`;
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("gives a Note a Markdown file on its first edit and mirrors the text for search", async () => {
    await seedNote(id);
    expect(await writeNote(id, { kind: "body", markdown: "" })).toEqual({
      ok: true,
      revision: null,
    });
    expect((await row(id))?.files).toEqual([]);

    await writeNote(id, { kind: "body", markdown: "# Plan\n\n- [ ] Ship" });

    expect(noteText(id)).toBe("# Plan\n\n- [ ] Ship\n");
    const saved = await row(id);
    expect(saved?.description).toBe("# Plan\n\n- [ ] Ship");
    expect(saved?.files).toMatchObject([
      { kind: "text_file", path: "note.md", mimeType: "text/markdown" },
    ]);
  });

  it("keeps frontmatter in the file when the body is edited", async () => {
    await seedNote(id);
    await writeNote(id, {
      kind: "source",
      source: "---\ntags: [pond]\n---\n\nFirst",
    });
    expect((await row(id))?.description).toBe("First");

    await writeNote(id, { kind: "body", markdown: "Edited" });

    expect(noteText(id)).toBe("---\ntags: [pond]\n---\n\nEdited\n");
    expect(await readNote(id)).toEqual({
      markdown: "Edited",
      frontmatter: "---\ntags: [pond]\n---\n\n",
      path: "note.md",
      revision: expect.any(String),
    });
  });

  it("takes an edit made in another app and updates the Save", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: "Inside Pond" });
    writeFileSync(join(saveDir(id), "note.md"), "Outside Pond\n");

    expect((await readNote(id))?.markdown).toBe("Outside Pond");
    const saved = await row(id);
    expect(saved?.description).toBe("Outside Pond");
    expect(saved?.files[0]?.size).toBe("Outside Pond\n".length);
  });

  it("stamps when a Note was last edited, in Pond or in another app, and not when it is only read", async () => {
    await seedNote(id);
    expect((await row(id))?.editedAt).toBeNull();

    await writeNote(id, { kind: "body", markdown: "First" });
    const first = (await row(id))?.editedAt?.getTime() ?? 0;
    expect(first).toBeGreaterThan(0);

    const db = await getDb();
    db.update(saves)
      .set({ editedAt: new Date(1) })
      .where(eq(saves.id, id))
      .run();
    await readNote(id);
    expect((await row(id))?.editedAt?.getTime()).toBe(1);

    writeFileSync(join(saveDir(id), "note.md"), "Outside Pond\n");
    await readNote(id);
    expect((await row(id))?.editedAt?.getTime()).toBeGreaterThan(1);
  });

  it("brings an imported file's description in line with the file without rewriting it", async () => {
    await seedNote(id, { title: "Spec" });
    await writeNote(id, {
      kind: "source",
      source: "---\nstatus: draft\n---\n# Spec\n\nBody",
    });
    const before = noteText(id);
    const db = await getDb();
    db.update(saves)
      .set({ description: "---\nstatus: draft\n---\n# Spec\n\nBody" })
      .where(eq(saves.id, id))
      .run();

    expect((await readNote(id))?.markdown).toBe("Body");
    expect((await row(id))?.description).toBe("Body");
    expect(noteText(id)).toBe(before);
  });

  it("moves a heading that repeated the title along with a rename", async () => {
    await seedNote(id, { title: "Old" });
    await writeNote(id, { kind: "source", source: "# Old\n\nBody" });
    expect((await readNote(id))?.markdown).toBe("Body");

    const db = await getDb();
    db.update(saves).set({ title: "New" }).where(eq(saves.id, id)).run();
    await retitleNote(id, "Old");

    expect(noteText(id)).toBe("# New\n\nBody\n");
  });

  it("reads and writes the file's revision, and a matching base writes verbatim", async () => {
    await seedNote(id);
    const first = await writeNote(id, { kind: "body", markdown: "Base text" });
    if (!first.ok) throw new Error(first.error);
    expect(first.revision).toEqual(expect.any(String));
    expect(await readNote(id)).toMatchObject({
      markdown: "Base text",
      revision: first.revision,
    });

    const next = await writeNote(id, {
      kind: "body",
      markdown: "Edited text",
      base: { revision: first.revision, markdown: "Base text" },
    });

    expect(next).toEqual({
      ok: true,
      revision: expect.any(String),
    });
    expect(noteText(id)).toBe("Edited text\n");
  });

  it("merges a stale editor write with an append in either order", async () => {
    let mergedWhenAppendFirst: string | undefined;
    for (const appendFirst of [true, false]) {
      const noteId = `${id}-${appendFirst ? "append" : "write"}`;
      await seedNote(noteId);
      const first = await writeNote(noteId, {
        kind: "body",
        markdown: "Editor base",
      });
      if (!first.ok) throw new Error(first.error);
      const base = { revision: first.revision, markdown: "Editor base" };
      const append = () => appendNote(noteId, async () => "F");
      const write = () =>
        writeNote(noteId, {
          kind: "body",
          markdown: "Editor base\n\neditor text",
          base,
        });
      let appendedPromise: ReturnType<typeof append>;
      let writtenPromise: ReturnType<typeof write>;
      if (appendFirst) {
        appendedPromise = append();
        writtenPromise = write();
      } else {
        writtenPromise = write();
        appendedPromise = append();
      }
      const [appended, written] = await Promise.all([
        appendedPromise,
        writtenPromise,
      ]);

      expect(appended.ok).toBe(true);
      if (!written.ok) throw new Error(written.error);
      const text = noteText(noteId);
      expect(text).toContain("editor text");
      expect(text).toContain("F");
      if (appendFirst) {
        mergedWhenAppendFirst = written.merged;
      }
    }
    expect(mergedWhenAppendFirst).toBe("Editor base\n\neditor text\n\nF");
  });

  it("keeps a write without a base as a full overwrite", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: "Before" });
    await appendNote(id, async () => "Appended");

    const result = await writeNote(id, { kind: "body", markdown: "Replace" });

    expect(result.ok).toBe(true);
    expect(noteText(id)).toBe("Replace\n");
  });

  it("appending to a fileless text Note creates note.md", async () => {
    await seedNote(id, { description: "Already here" });

    const result = await appendNote(id, async () => "Added");

    expect(result).toEqual({ ok: true, revision: expect.any(String) });
    expect(noteText(id)).toBe("Already here\n\nAdded\n");
  });

  it("refuses to append to deleted or non-local Notes", async () => {
    await seedNote(id);
    const db = await getDb();
    db.update(saves)
      .set({ deletedAt: new Date() })
      .where(eq(saves.id, id))
      .run();
    await seedNote(`${id}-web`);
    db.update(saves)
      .set({ source: "web" })
      .where(eq(saves.id, `${id}-web`))
      .run();

    expect(await appendNote(id, async () => "Added")).toEqual({
      ok: false,
      error: "This Note can't be changed.",
    });
    expect(await appendNote(`${id}-web`, async () => "Added")).toEqual({
      ok: false,
      error: "This Note can't be changed.",
    });
  });

  it("refuses to append to a text file that isn't a Note", async () => {
    await seedNote(id);
    const db = await getDb();
    db.update(saves)
      .set({
        files: [{ kind: "text_file", path: "todo.txt", sha256: "x", size: 4 }],
      })
      .where(eq(saves.id, id))
      .run();

    expect(await appendNote(id, async () => "Added")).toEqual({
      ok: false,
      error: "This Note can't be changed.",
    });
    expect(existsSync(join(saveDir(id), "note.md"))).toBe(false);
  });

  it("stores a pasted image beside the Note and links the same file again instead of copying it twice", async () => {
    await seedNote(id);
    const image = Buffer.from("not really a png");

    const first = await addNoteFiles(id, [
      { bytes: image, filename: "Pasted Image.png" },
    ]);
    const second = await addNoteFiles(id, [
      { bytes: image, filename: "Pasted Image.png" },
    ]);

    expect(first).toEqual({
      ok: true,
      files: [
        { path: "Pasted Image.png", name: "Pasted Image.png", image: true },
      ],
    });
    expect(second).toEqual(first);
    expect(readFileSync(join(saveDir(id), "Pasted Image.png"))).toEqual(image);
    const saved = await row(id);
    expect(saved?.mediaType).toBe("text");
    expect(saved?.files).toHaveLength(1);
  });
});
