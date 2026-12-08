import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { saveDir } from "../paths";

/**
 * A Note's prior text, kept beside its file when an edit settles. Versions
 * never become Assets: they are not in the Save's `files`, so identity,
 * dedupe, and Share Pages never see them.
 */
const VERSIONS_DIR = "versions";

/** One version per settling window, so a long editing session does not fill the folder. */
const SETTLE_WINDOW_MS = 5 * 60_000;

/** Versions are lightweight recovery, not an archive: the oldest fall away past this many. */
const MAX_VERSIONS = 25;

const VERSION_NAME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.md$/;

export interface NoteVersion {
  /** The version's file name inside the Note's `versions` folder. */
  name: string;
  createdAt: number;
  sizeBytes: number;
}

function versionsDir(id: string): string {
  return join(saveDir(id), VERSIONS_DIR);
}

function nameFor(date: Date): string {
  return `${date.toISOString().slice(0, 19).replaceAll(":", "-")}Z.md`;
}

function createdAtFor(name: string): number | null {
  const match = VERSION_NAME.exec(name);
  if (!match) return null;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = match
    .slice(1)
    .map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

async function existingVersions(id: string): Promise<Array<string>> {
  const names = await readdir(versionsDir(id)).catch(() => []);
  return names.filter((name) => VERSION_NAME.test(name));
}

/**
 * Keeps the text a Note is about to replace, at most once per settling
 * window. `force` skips the window for a restore, where the replaced text
 * must never be lost.
 */
export async function captureNoteVersion(
  id: string,
  bytes: Buffer,
  { force = false }: { force?: boolean } = {},
): Promise<void> {
  const existing = await existingVersions(id);
  if (!force && existing.length) {
    const newest = Math.max(...existing.map((name) => createdAtFor(name) ?? 0));
    if (Date.now() - newest < SETTLE_WINDOW_MS) return;
  }
  await mkdir(versionsDir(id), { recursive: true });
  /** The name carries its time, so a same-second capture steps forward until it is free. */
  const stamp = new Date(Date.now());
  let name = nameFor(stamp);
  while (existing.includes(name)) {
    stamp.setSeconds(stamp.getSeconds() + 1);
    name = nameFor(stamp);
  }
  await writeFile(join(versionsDir(id), name), bytes);

  const all = await existingVersions(id);
  const ordered = all
    .map((name) => ({ name, createdAt: createdAtFor(name) ?? 0 }))
    .sort((a, b) => b.createdAt - a.createdAt);
  await Promise.all(
    ordered
      .slice(MAX_VERSIONS)
      .map((version) =>
        rm(join(versionsDir(id), version.name), { force: true }),
      ),
  );
}

/** A Note's versions, newest first. A Note that was never edited over has none. */
export async function listNoteVersions(
  id: string,
): Promise<Array<NoteVersion>> {
  const names = await existingVersions(id);
  const versions = await Promise.all(
    names.map(async (name) => {
      const createdAt = createdAtFor(name);
      if (createdAt === null) return null;
      const info = await stat(join(versionsDir(id), name)).catch(() => null);
      if (!info?.isFile()) return null;
      return { name, createdAt, sizeBytes: info.size };
    }),
  );
  return versions
    .filter((version): version is NoteVersion => version !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * A version's whole Markdown file, frontmatter included, or null when it is
 * not there. The strict name pattern keeps the read inside the folder.
 */
export async function readNoteVersion(
  id: string,
  name: string,
): Promise<string | null> {
  if (!VERSION_NAME.test(name)) return null;
  const bytes = await readFile(join(versionsDir(id), name)).catch(() => null);
  return bytes ? bytes.toString("utf8") : null;
}
