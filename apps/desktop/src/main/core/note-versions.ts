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

/** A plain version ends in `.md`. A locked Note's versions are sealed envelopes and end in `.locked.json`. */
const VERSION_NAME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.(?:md|locked\.json)$/;
const SEALED_SUFFIX = ".locked.json";

export interface NoteVersion {
  /** The version's file name inside the Note's `versions` folder. */
  name: string;
  createdAt: number;
  sizeBytes: number;
}

function versionsDir(id: string): string {
  return join(saveDir(id), VERSIONS_DIR);
}

function stampFor(date: Date): string {
  return `${date.toISOString().slice(0, 19).replaceAll(":", "-")}Z`;
}

function nameFor(date: Date, sealed: boolean): string {
  return `${stampFor(date)}${sealed ? SEALED_SUFFIX : ".md"}`;
}

/** Whether a version is a locked Note's sealed envelope rather than plain Markdown. */
export function isSealedVersionName(name: string): boolean {
  return name.endsWith(SEALED_SUFFIX);
}

function stampOf(name: string): string {
  return name.slice(0, name.indexOf("Z") + 1);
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
  { force = false, sealed = false }: { force?: boolean; sealed?: boolean } = {},
): Promise<void> {
  const existing = await existingVersions(id);
  if (!force && existing.length) {
    const newest = Math.max(...existing.map((name) => createdAtFor(name) ?? 0));
    if (Date.now() - newest < SETTLE_WINDOW_MS) return;
  }
  await mkdir(versionsDir(id), { recursive: true });
  /** The name carries its time, so a same-second capture steps forward until it is free. */
  const stamp = new Date(Date.now());
  const taken = new Set(existing.map(stampOf));
  while (taken.has(stampFor(stamp))) {
    stamp.setSeconds(stamp.getSeconds() + 1);
  }
  const name = nameFor(stamp, sealed);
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
 * A version's file as it sits on disk, or null when it is not there: plain
 * Markdown, or a locked Note's sealed envelope. The strict name pattern keeps
 * the read inside the folder.
 */
export async function readNoteVersion(
  id: string,
  name: string,
): Promise<string | null> {
  if (!VERSION_NAME.test(name)) return null;
  const bytes = await readFile(join(versionsDir(id), name)).catch(() => null);
  return bytes ? bytes.toString("utf8") : null;
}

/**
 * Converts every version through `convert`, under the same time and the
 * other suffix: sealing a Note's history when it is locked, opening it when
 * the lock is removed. Every version converts in memory first, so one that
 * won't convert changes nothing on disk. The returned call writes them, each
 * new file before the old one is removed, so a failure part way leaves every
 * version readable.
 */
export async function prepareNoteVersions(
  id: string,
  sealed: boolean,
  convert: (text: string) => string,
): Promise<() => Promise<void>> {
  const converted: Array<{ name: string; next: string; text: string }> = [];
  for (const name of await existingVersions(id)) {
    if (isSealedVersionName(name) === sealed) continue;
    const text = await readFile(join(versionsDir(id), name), "utf8");
    const next = `${stampOf(name)}${sealed ? SEALED_SUFFIX : ".md"}`;
    converted.push({ name, next, text: convert(text) });
  }
  return async () => {
    for (const version of converted) {
      await writeFile(join(versionsDir(id), version.next), version.text);
      await rm(join(versionsDir(id), version.name), { force: true });
    }
  };
}
