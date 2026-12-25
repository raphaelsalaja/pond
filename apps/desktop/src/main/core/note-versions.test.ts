import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths, saveDir } from "../paths";
import { restoreNoteVersion, writeNote } from "./note-file";
import { listNoteVersions, readNoteVersion } from "./note-versions";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedNote(id: string, title = "Harbor Notes"): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      title,
      description: null,
    })
    .run();
}

function versionFiles(id: string): Array<string> {
  try {
    return readdirSync(join(saveDir(id), "versions"));
  } catch {
    return [];
  }
}

/** Puts a version in place without the cost of a whole Note write. */
function placeVersion(id: string, createdAt: number): void {
  const folder = join(saveDir(id), "versions");
  const stamp = new Date(createdAt).toISOString().slice(0, 19);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${stamp.replaceAll(":", "-")}Z.md`), "Older\n");
}

const START = new Date("2026-12-07T10:00:00Z").getTime();
const MINUTE = 60_000;

async function write(id: string, markdown: string): Promise<void> {
  const result = await writeNote(id, { kind: "body", markdown });
  expect(result).toEqual({ ok: true, revision: expect.any(String) });
}

describe.skipIf(!nativeSqliteAvailable())("Note versions", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-note-versions-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    /** Only the clock is faked: the write path's real timers still run. */
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
  });

  afterEach(() => {
    vi.useRealTimers();
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("keeps the prior text as a version when an edit overwrites a Note's file", async () => {
    await seedNote("note");
    await write("note", "First draft");

    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");

    const versions = await listNoteVersions("note");
    expect(versions).toHaveLength(1);
    expect(await readNoteVersion("note", versions[0]!.name)).toBe(
      "First draft\n",
    );
  });

  it("takes no version for a Note's first write, when there is no file to preserve", async () => {
    await seedNote("note");
    await write("note", "First draft");
    expect(versionFiles("note")).toEqual([]);
  });

  it("takes at most one version inside a settling window", async () => {
    await seedNote("note");
    await write("note", "First draft");

    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");
    vi.setSystemTime(START + 11 * MINUTE);
    await write("note", "Third draft");
    vi.setSystemTime(START + 12 * MINUTE);
    await write("note", "Fourth draft");

    const versions = await listNoteVersions("note");
    expect(versions).toHaveLength(1);
    expect(await readNoteVersion("note", versions[0]!.name)).toBe(
      "First draft\n",
    );
  });

  it("takes a fresh version once the window has passed", async () => {
    await seedNote("note");
    await write("note", "First draft");

    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");
    vi.setSystemTime(START + 20 * MINUTE);
    await write("note", "Third draft");

    const versions = await listNoteVersions("note");
    expect(versions).toHaveLength(2);
    const texts = await Promise.all(
      versions.map((version) => readNoteVersion("note", version.name)),
    );
    expect(texts).toContain("First draft\n");
    expect(texts).toContain("Second draft\n");
  });

  it("takes no version when a write changes nothing", async () => {
    await seedNote("note");
    await write("note", "First draft");

    vi.setSystemTime(START + 10 * MINUTE);
    await writeNote("note", { kind: "body", markdown: "First draft" });

    expect(versionFiles("note")).toEqual([]);
  });

  it("lists versions newest first with their creation times", async () => {
    await seedNote("note");
    await write("note", "First draft");
    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");
    vi.setSystemTime(START + 20 * MINUTE);
    await write("note", "Third draft");

    const versions = await listNoteVersions("note");
    expect(versions).toHaveLength(2);
    expect(versions[0]!.createdAt).toBeGreaterThan(versions[1]!.createdAt);
    expect(versions[1]!.createdAt).toBe(START + 10 * MINUTE);
  });

  it("bounds how many versions a Note keeps", async () => {
    await seedNote("note");
    await write("note", "Draft 0");
    const older = Array.from(
      { length: 24 },
      (_, index) => START - index * 10 * MINUTE,
    );
    for (const createdAt of older) placeVersion("note", createdAt);
    const added: Array<number> = [];
    for (let round = 1; round <= 3; round += 1) {
      const now = START + round * 10 * MINUTE;
      vi.setSystemTime(now);
      await write("note", `Draft ${round}`);
      added.unshift(now);
    }

    const versions = await listNoteVersions("note");
    /** The newest 25 survive the pruning, and the two oldest are gone. */
    expect(versions.map((version) => version.createdAt)).toEqual([
      ...added,
      ...older.slice(0, 22),
    ]);
    expect(versionFiles("note")).toHaveLength(versions.length);
    expect(await readNoteVersion("note", versions[0]!.name)).toBe("Draft 2\n");
  });

  it("restores a version through the Note's own write path", async () => {
    await seedNote("note");
    await write("note", "First draft");
    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");

    const versions = await listNoteVersions("note");
    const result = await restoreNoteVersion("note", versions[0]!.name);
    expect(result).toEqual({ ok: true, revision: expect.any(String) });

    const db = await getDb();
    const row = db.select().from(saves).all()[0];
    expect(row?.description).toBe("First draft");
  });

  it("keeps the text a restore replaces as a new version, even inside the window", async () => {
    await seedNote("note");
    await write("note", "First draft");
    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");

    const before = await listNoteVersions("note");
    expect(before).toHaveLength(1);

    /** The window since that version has not passed, yet restoring must not lose "Second draft". */
    await restoreNoteVersion("note", before[0]!.name);

    const versions = await listNoteVersions("note");
    expect(versions).toHaveLength(2);
    const texts = await Promise.all(
      versions.map((version) => readNoteVersion("note", version.name)),
    );
    expect(texts).toContain("Second draft\n");
    expect(texts).toContain("First draft\n");
  });

  it("refuses a version name that escapes the Note's folder", async () => {
    await seedNote("note");
    await write("note", "First draft");
    vi.setSystemTime(START + 10 * MINUTE);
    await write("note", "Second draft");

    expect(await readNoteVersion("note", "../note.md")).toBeNull();
    expect(await readNoteVersion("note", "../../info.json")).toBeNull();
    expect((await restoreNoteVersion("note", "../note.md")).ok).toBe(false);
  });

  it("reports when a version is no longer there", async () => {
    await seedNote("note");
    await write("note", "First draft");
    expect(await readNoteVersion("note", "2020-01-01T00-00-00Z.md")).toBeNull();
    const result = await restoreNoteVersion("note", "2020-01-01T00-00-00Z.md");
    expect(result.ok).toBe(false);
  });
});
