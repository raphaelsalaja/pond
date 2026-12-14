import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject } from "@pond/schema/json";
import type Database from "better-sqlite3";
import { ulid } from "ulid";
import { ExcerptSchema } from "../../../shared/excerpt-contracts";
import type { Excerpt } from "../../../shared/excerpt-contracts";
import {
  createFile,
  createSerialQueue,
  replaceFile,
} from "../../lib/atomic-file";
import { withFileLock } from "../file-lock";
import { getExcerpt, reconcileExcerpts } from "./excerpt-index";
import {
  EXCERPT_FORMAT_VERSION,
  EXCERPTS_DIR,
  excerptFileName,
  excerptFilesDir,
  parseExcerptFile,
  serializeExcerpt,
} from "./format";

/** A new Excerpt's id: a ULID, so files sort by when they were made. */
export function newExcerptId(): string {
  return ulid();
}

/** The most a snapshot's images may take on disk, so one Excerpt can't quietly copy a whole folder. */
export const EXCERPT_FILES_LIMIT = 25 * 1024 * 1024;

/** A file the snapshot carries, such as an image it shows. */
export interface ExcerptFile {
  /** A plain file name: letters, digits, `.`, `_` and `-`. */
  name: string;
  bytes: Uint8Array;
}

/** What a new Excerpt holds. The writer gives it its id, version and dates. */
export type ExcerptDraft = Omit<
  Excerpt,
  "id" | "version" | "capturedAt" | "updatedAt"
>;

/** Everything needed to put a deleted Excerpt back as it was. */
export interface ExcerptBackup {
  id: string;
  text: string;
  files: Array<ExcerptFile>;
}

export type ExcerptWrite =
  | { ok: true; excerpt: Excerpt }
  | { ok: false; error: string };

/** An update, with the Excerpt as it was before, so Undo can put it back. */
export type ExcerptUpdate =
  | { ok: true; excerpt: Excerpt; previous: ExcerptBackup }
  | { ok: false; error: string };

export type ExcerptRemove =
  | { ok: true; backup: ExcerptBackup | null }
  | { ok: false; error: string };

export interface ExcerptWriterBinding {
  root: string;
  libraryId: string;
  sqlite: Database.Database;
  /** Shared by every process writing this Library's Excerpts, beside the index so it never syncs. */
  lockPath?: string;
  now?: () => Date;
  /** Told after a write lands, with the ids it touched. */
  changed?: (ids: ReadonlyArray<string>) => void;
}

export interface ExcerptWriter {
  readonly libraryId: string;
  /** With `id`, the Excerpt takes it, so a snapshot can link its images before it exists. */
  create(
    libraryId: string,
    draft: ExcerptDraft,
    files?: ReadonlyArray<ExcerptFile>,
    id?: string,
  ): Promise<ExcerptWrite>;
  /**
   * Changes one Excerpt. `change` gets the file as it is on disk now, not the
   * index, so an edit made in another app since the last scan is kept.
   */
  update(
    libraryId: string,
    id: string,
    change: (current: Excerpt) => Excerpt | { error: string },
    files?: ReadonlyArray<ExcerptFile>,
  ): Promise<ExcerptUpdate>;
  remove(libraryId: string, id: string): Promise<ExcerptRemove>;
  /** Puts back an Excerpt `remove` took away, under the same id. */
  restore(libraryId: string, backup: ExcerptBackup): Promise<ExcerptWrite>;
  /** Puts an Excerpt back as `update` found it, over whatever it is now. */
  revert(libraryId: string, backup: ExcerptBackup): Promise<ExcerptWrite>;
}

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

function checkFiles(files: ReadonlyArray<ExcerptFile>): string | null {
  let total = 0;
  const names = new Set<string>();
  for (const file of files) {
    if (!FILE_NAME.test(file.name) || file.name.includes("..")) {
      return "A snapshot file has a name Pond can't use.";
    }
    if (names.has(file.name)) return "Two snapshot files share a name.";
    names.add(file.name);
    total += file.bytes.byteLength;
  }
  return total > EXCERPT_FILES_LIMIT
    ? "The images in this passage are over 25 MB. Make an Excerpt of fewer blocks."
    : null;
}

/** Writes to one Library's `excerpts/` run one at a time, whichever writer asked. */
const serialized = createSerialQueue();

async function writeFiles(
  directory: string,
  files: ReadonlyArray<ExcerptFile>,
): Promise<void> {
  if (files.length === 0) return;
  await mkdir(directory, { recursive: true });
  for (const file of files) {
    await replaceFile(join(directory, file.name), file.bytes, "excerpt");
  }
}

async function readFiles(directory: string): Promise<Array<ExcerptFile>> {
  const names = await readdir(directory).catch(() => []);
  const files: Array<ExcerptFile> = [];
  for (const name of names.toSorted((a, b) => a.localeCompare(b))) {
    if (!FILE_NAME.test(name)) continue;
    const bytes = await readFile(join(directory, name)).catch(() => null);
    if (bytes) files.push({ name, bytes });
  }
  return files;
}

/**
 * The one way Pond writes Excerpts. Every write checks the caller's
 * `libraryId`, waits for the writes before it in this process and, through the
 * lock, in every other, lands in the file first, and is read back into the
 * index from the file.
 */
export function createExcerptWriter(
  binding: ExcerptWriterBinding,
): ExcerptWriter {
  const dir = join(binding.root, EXCERPTS_DIR);
  const fileFor = (id: string) => join(dir, excerptFileName(id));
  const filesFor = (id: string) => join(dir, excerptFilesDir(id));

  const run = <T extends { ok: boolean }>(
    libraryId: string,
    write: () => Promise<T>,
  ): Promise<T | { ok: false; error: string }> =>
    serialized(binding.root, async () => {
      if (libraryId !== binding.libraryId) {
        return { ok: false, error: "That Excerpt is for a different Library." };
      }
      if (!binding.lockPath) return write();
      const held = await withFileLock(binding.lockPath, write);
      return held.locked
        ? held.value
        : {
            ok: false,
            error: "Another process kept Excerpts locked. Try again.",
          };
    });

  const indexed = async (id: string): Promise<ExcerptWrite> => {
    await reconcileExcerpts(binding.sqlite, binding.root);
    const excerpt = getExcerpt(binding.sqlite, id);
    if (!excerpt) {
      return {
        ok: false,
        error: "Pond wrote the Excerpt but couldn't index it.",
      };
    }
    binding.changed?.([id]);
    return { ok: true, excerpt };
  };

  /** Reads one Excerpt from disk, refusing a file this build can't read in full. */
  const readCurrent = async (
    id: string,
  ): Promise<
    | { ok: true; excerpt: Excerpt; extra: JsonObject }
    | { ok: false; error: string }
  > => {
    const text = await readFile(fileFor(id), "utf8").catch(() => null);
    if (text === null) {
      return { ok: false, error: "That Excerpt is gone." };
    }
    const parsed = parseExcerptFile(text);
    if (!parsed.ok) {
      return {
        ok: false,
        error: `Pond won't change ${excerptFileName(id)}: ${parsed.message}`,
      };
    }
    if (parsed.excerpt.id !== id) {
      return { ok: false, error: "That Excerpt's file changed. Try again." };
    }
    return { ok: true, excerpt: parsed.excerpt, extra: parsed.extra };
  };

  return {
    libraryId: binding.libraryId,

    create(libraryId, draft, files = [], given) {
      return run(libraryId, async (): Promise<ExcerptWrite> => {
        const filesError = checkFiles(files);
        if (filesError) return { ok: false, error: filesError };
        const now = (binding.now?.() ?? new Date()).toISOString();
        const id = given ?? newExcerptId();
        const checked = ExcerptSchema.safeParse({
          ...draft,
          id,
          version: EXCERPT_FORMAT_VERSION,
          capturedAt: now,
          updatedAt: now,
        });
        if (!checked.success) {
          return {
            ok: false,
            error:
              checked.error.issues[0]?.message ?? "That Excerpt isn't valid.",
          };
        }
        /** Images land first, so the file never names one that isn't there yet. */
        await writeFiles(filesFor(id), files);
        const created = await createFile(
          fileFor(id),
          serializeExcerpt(checked.data),
          "excerpt",
        );
        if (!created) {
          await rm(filesFor(id), { recursive: true, force: true });
          return {
            ok: false,
            error: "An Excerpt with that id already exists.",
          };
        }
        return indexed(id);
      });
    },

    update(libraryId, id, change, files) {
      return run(libraryId, async (): Promise<ExcerptUpdate> => {
        const current = await readCurrent(id);
        if (!current.ok) return current;
        const previous: ExcerptBackup = {
          id,
          text: await readFile(fileFor(id), "utf8"),
          files: await readFiles(filesFor(id)),
        };
        const next = change(current.excerpt);
        if ("error" in next) return { ok: false, error: next.error };
        const now = (binding.now?.() ?? new Date()).toISOString();
        const checked = ExcerptSchema.safeParse({
          ...next,
          id,
          version: EXCERPT_FORMAT_VERSION,
          capturedAt: current.excerpt.capturedAt,
          updatedAt: now,
        });
        if (!checked.success) {
          return {
            ok: false,
            error:
              checked.error.issues[0]?.message ?? "That Excerpt isn't valid.",
          };
        }
        if (files) {
          const filesError = checkFiles(files);
          if (filesError) return { ok: false, error: filesError };
          await rm(filesFor(id), { recursive: true, force: true });
          await writeFiles(filesFor(id), files);
        }
        await replaceFile(
          fileFor(id),
          serializeExcerpt(checked.data, current.extra),
          "excerpt",
        );
        const written = await indexed(id);
        return written.ok ? { ...written, previous } : written;
      });
    },

    remove(libraryId, id) {
      return run(libraryId, async (): Promise<ExcerptRemove> => {
        const text = await readFile(fileFor(id), "utf8").catch(() => null);
        if (text === null) {
          await reconcileExcerpts(binding.sqlite, binding.root);
          return { ok: true, backup: null };
        }
        const parsed = parseExcerptFile(text);
        if (!parsed.ok || parsed.excerpt.id !== id) {
          return {
            ok: false,
            error: "That Excerpt's file changed. It was kept.",
          };
        }
        const files = await readFiles(filesFor(id));
        await rm(fileFor(id), { force: true });
        await rm(filesFor(id), { recursive: true, force: true });
        await reconcileExcerpts(binding.sqlite, binding.root);
        binding.changed?.([id]);
        return { ok: true, backup: { id, text, files } };
      });
    },

    restore(libraryId, backup) {
      return run(libraryId, async (): Promise<ExcerptWrite> => {
        const parsed = parseExcerptFile(backup.text);
        if (!parsed.ok || parsed.excerpt.id !== backup.id) {
          return { ok: false, error: "That Excerpt can't be put back." };
        }
        const filesError = checkFiles(backup.files);
        if (filesError) return { ok: false, error: filesError };
        const there = await stat(fileFor(backup.id)).catch(() => null);
        if (there) return indexed(backup.id);
        await writeFiles(filesFor(backup.id), backup.files);
        await createFile(fileFor(backup.id), backup.text, "excerpt");
        return indexed(backup.id);
      });
    },

    revert(libraryId, backup) {
      return run(libraryId, async (): Promise<ExcerptWrite> => {
        const parsed = parseExcerptFile(backup.text);
        if (!parsed.ok || parsed.excerpt.id !== backup.id) {
          return { ok: false, error: "That Excerpt can't be put back." };
        }
        const filesError = checkFiles(backup.files);
        if (filesError) return { ok: false, error: filesError };
        await rm(filesFor(backup.id), { recursive: true, force: true });
        await writeFiles(filesFor(backup.id), backup.files);
        await replaceFile(fileFor(backup.id), backup.text, "excerpt");
        return indexed(backup.id);
      });
    },
  };
}
