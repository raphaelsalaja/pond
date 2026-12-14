import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves, syncActions } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import { isNoteSaveRow } from "../../../shared/note-saves";
import { closeDb, getDb } from "../../db";
import { agentOperationsForQueries } from "../../ipc/queries/agent-operations";
import { query } from "../../ipc/queries/params";
import {
  invalidatePaths,
  libraryRoot,
  resolvePaths,
  saveDir,
} from "../../paths";
import { saveExcerpts } from "../memory/reflect";
import { appendToNote, extractNote } from "../note-extract";
import {
  addNoteFiles,
  appendNote,
  readNote,
  readNoteVersionText,
  restoreNoteVersion,
  writeNote,
} from "../note-file";
import { lockedNoteWhere, noteSaveWhere } from "../note-saves";
import { listNoteVersions } from "../note-versions";
import { createLibraryLock, LibraryKey } from "./library-key";
import type { ScryptParams } from "./library-key";
import { lockNote, removeNoteLock } from "./lock-note";
import {
  adoptLibraryKey,
  currentLibraryKey,
  lockNotesNow,
  NoteLockedError,
  noteLockStatus,
  unlockWithPassword,
} from "./session";

const FAST: ScryptParams = { N: 2 ** 14, r: 8, p: 1 };
const PASSWORD = "harbor lantern 1973";
/** A word that appears only in the Note's text, so any copy of it on disk or in the index is a leak. */
const SECRET = "marmalade-sextant";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedNote(id: string, title = "Diary"): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      title,
    })
    .run();
}

async function row(id: string) {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.id, id)).get();
}

/** Every file under a folder, so a test can look for plaintext anywhere a Note keeps things. */
function filesUnder(dir: string): Array<string> {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

function plaintextFiles(id: string): Array<string> {
  return filesUnder(saveDir(id)).filter((path) =>
    readFileSync(path).toString("utf8").includes(SECRET),
  );
}

async function loggedText(id: string): Promise<boolean> {
  const db = await getDb();
  return db
    .select()
    .from(syncActions)
    .where(eq(syncActions.modelId, id))
    .all()
    .some((action) =>
      JSON.stringify([action.data, action.prevData]).includes(SECRET),
    );
}

describe.skipIf(!nativeSqliteAvailable())("Locked Notes", () => {
  let directory = "";
  let notes = 0;
  let id = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-lock-note-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    await getDb();
    /** The default scrypt cost is for people; the tests use the floor the format allows. */
    const key = await createLibraryLock(libraryRoot(), PASSWORD, FAST);
    await adoptLibraryKey(key);
  }, 30_000);

  beforeEach(async () => {
    notes += 1;
    id = `locked-${notes}`;
    if (!currentLibraryKey()) await unlockWithPassword(PASSWORD);
  });

  afterEach(() => {
    lockNotesNow();
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  async function lockedNoteWith(text: string): Promise<void> {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: text });
    expect(await lockNote(id)).toEqual({ ok: true });
  }

  it("seals the text and leaves no plaintext in the Note's folder, the index or the change log", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: `First ${SECRET}` });
    expect(await loggedText(id)).toBe(true);

    expect(await lockNote(id)).toEqual({ ok: true });

    const saved = await row(id);
    expect(saved?.description).toBeNull();
    expect(saved?.files.map((file) => file.path)).toContain("note.locked.json");
    expect(saved?.files.some((file) => file.path === "note.md")).toBe(false);
    expect(existsSync(join(saveDir(id), "note.md"))).toBe(false);
    expect(plaintextFiles(id)).toEqual([]);
    expect(await loggedText(id)).toBe(false);
    expect(saved && isNoteSaveRow(saved)).toBe(true);
  });

  it("opens the text only while the Library's locked Notes are unlocked", async () => {
    await lockedNoteWith(`Dear diary, ${SECRET}`);
    expect((await readNote(id))?.markdown).toBe(`Dear diary, ${SECRET}`);

    lockNotesNow();
    expect(await noteLockStatus()).toEqual({
      hasPassword: true,
      unlocked: false,
    });
    await expect(readNote(id)).rejects.toBeInstanceOf(NoteLockedError);
    expect(await writeNote(id, { kind: "body", markdown: "Lost" })).toEqual({
      ok: false,
      error: new NoteLockedError().message,
    });

    await expect(unlockWithPassword("wrong password")).rejects.toThrow(
      "That password doesn't unlock",
    );
    await unlockWithPassword(PASSWORD);
    expect((await readNote(id))?.markdown).toBe(`Dear diary, ${SECRET}`);
  });

  it("keeps edits and their versions sealed", async () => {
    await lockedNoteWith(`Draft ${SECRET}`);
    const result = await writeNote(id, {
      kind: "body",
      markdown: `Second ${SECRET}`,
    });
    expect(result).toMatchObject({ ok: true });

    expect(plaintextFiles(id)).toEqual([]);
    expect((await row(id))?.description).toBeNull();
    const versions = await listNoteVersions(id);
    expect(versions.length).toBeGreaterThan(0);
    expect(
      versions.every((version) => version.name.endsWith(".locked.json")),
    ).toBe(true);
    const oldest = versions.at(-1);
    expect(oldest && (await readNoteVersionText(id, oldest.name))).toContain(
      "Draft",
    );

    expect(oldest && (await restoreNoteVersion(id, oldest.name))).toMatchObject(
      { ok: true },
    );
    expect((await readNote(id))?.markdown).toBe(`Draft ${SECRET}`);
    expect(plaintextFiles(id)).toEqual([]);
  });

  it("seals the versions a Note had before it was locked", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: `Old ${SECRET}` });
    /** A version older than the settling window, as a Note edited yesterday has. */
    mkdirSync(join(saveDir(id), "versions"), { recursive: true });
    writeFileSync(
      join(saveDir(id), "versions", "2020-01-01T00-00-00Z.md"),
      `Older ${SECRET}\n`,
    );
    expect(await lockNote(id)).toEqual({ ok: true });

    expect(plaintextFiles(id)).toEqual([]);
    expect(
      await readNoteVersionText(id, "2020-01-01T00-00-00Z.locked.json"),
    ).toBe(`Older ${SECRET}\n`);
  });

  it("puts a plain Markdown file and versions back when the lock is removed", async () => {
    await lockedNoteWith(`Back ${SECRET}`);
    await writeNote(id, { kind: "body", markdown: `Again ${SECRET}` });

    expect(await removeNoteLock(id)).toEqual({ ok: true });

    const saved = await row(id);
    expect(saved?.description).toBe(`Again ${SECRET}`);
    expect(saved?.files.some((file) => file.kind === "locked_note")).toBe(
      false,
    );
    expect(readFileSync(join(saveDir(id), "note.md"), "utf8")).toContain(
      `Again ${SECRET}`,
    );
    expect(
      (await listNoteVersions(id)).every((version) =>
        version.name.endsWith(".md"),
      ),
    ).toBe(true);
  });

  it("refuses to lock or remove a lock while locked Notes are closed", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: SECRET });
    lockNotesNow();
    expect(await lockNote(id)).toMatchObject({ ok: false });
    expect((await row(id))?.description).toBe(SECRET);
  });

  it("won't lock a Note with images or files beside its text", async () => {
    await seedNote(id);
    await writeNote(id, { kind: "body", markdown: "Photo" });
    await addNoteFiles(id, [
      { bytes: Buffer.from("not really a png"), filename: "Photo.png" },
    ]);
    expect(await lockNote(id)).toEqual({
      ok: false,
      error: "Notes with images or files can't be locked yet.",
    });
  });

  it("keeps blocks, files and other Notes' text out of a locked Note, and its text out of other Notes", async () => {
    await lockedNoteWith(SECRET);
    const other = `${id}-other`;
    await seedNote(other, "Plain");
    await writeNote(other, { kind: "body", markdown: "Plain words" });

    expect(await appendNote(id, async () => "More")).toMatchObject({
      ok: false,
    });
    expect(
      await addNoteFiles(id, [{ bytes: Buffer.from("x"), filename: "a.txt" }]),
    ).toMatchObject({ ok: false });
    expect(
      await appendToNote({
        sourceId: other,
        targetId: id,
        markdown: "Plain words",
        assets: [],
      }),
    ).toMatchObject({ ok: false });
    expect(
      await extractNote({ sourceId: id, markdown: SECRET, assets: [] }),
    ).toMatchObject({ ok: false });
    expect(
      await appendToNote({
        sourceId: id,
        targetId: other,
        markdown: SECRET,
        assets: [],
      }),
    ).toMatchObject({ ok: false });
    expect(plaintextFiles(other)).toEqual([]);
  });

  it("lists a locked Note among Notes but gives memory none of its words", async () => {
    await lockedNoteWith(SECRET);
    const db = await getDb();
    const listed = db
      .select({ id: saves.id })
      .from(saves)
      .where(noteSaveWhere())
      .all()
      .map((entry) => entry.id);
    expect(listed).toContain(id);
    const locked = db
      .select({ id: saves.id })
      .from(saves)
      .where(lockedNoteWhere())
      .all()
      .map((entry) => entry.id);
    expect(locked).toContain(id);
    expect(saveExcerpts(db.$raw, [id]).has(id)).toBe(false);
  });

  it("never hands an agent a locked Note, even while it is unlocked", async () => {
    await lockedNoteWith(SECRET);
    const operations = agentOperationsForQueries({
      "saves.readNote": query(z.object({ id: z.string() }), async ({ id }) => {
        const note = await readNote(id);
        return note
          ? { ok: true as const, ...note }
          : { ok: false as const, error: "missing" };
      }),
    });
    const read = operations.find(
      (operation) => operation.name === "saves.readNote",
    );
    const result = JSON.stringify(await read?.execute({ id }));
    expect(result).not.toContain(SECRET);
    expect(result).toContain("locked");
  });

  it("closes a session whose key belongs to another Library", async () => {
    const foreign = new LibraryKey("another-library", Buffer.alloc(32, 7));
    await expect(adoptLibraryKey(foreign)).rejects.toThrow(
      "doesn't belong to this Library",
    );
    expect(foreign.closed).toBe(true);
    expect(currentLibraryKey()).not.toBeNull();
  });
});
