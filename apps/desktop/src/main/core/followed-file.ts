import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db";

/**
 * A JSON file at the Library root that each index follows, such as `tags.json`. It
 * remembers the hash of the text an index reflects, by path, so an index's own writes
 * don't reload it and another Mac's do.
 */
export function createFollowedFile(name: string) {
  const indexed = new WeakMap<Db, Map<string, string>>();

  const pathIn = (root: string): string => join(root, name);

  const hashesOf = (db: Db): Map<string, string> => {
    const known = indexed.get(db);
    if (known) return known;
    const hashes = new Map<string, string>();
    indexed.set(db, hashes);
    return hashes;
  };

  const read = (root: string): string | null => {
    try {
      return readFileSync(pathIn(root), "utf8");
    } catch {
      return null;
    }
  };

  const forget = (db: Db, root: string): void => {
    hashesOf(db).delete(pathIn(root));
  };

  return {
    pathIn,
    read,
    /** The file's text, or null when it's missing or the index already reflects it. */
    readChanged(db: Db, root: string): string | null {
      const text = read(root);
      if (text === null) return null;
      return hashesOf(db).get(pathIn(root)) === hashText(text) ? null : text;
    },
    remember(db: Db, root: string, text: string): void {
      hashesOf(db).set(pathIn(root), hashText(text));
    },
    /** Drops the remembered hash, such as after a failed batch rolls the file back on disk. */
    forget,
    /**
     * Runs a change that reads the file in a transaction that holds the write lock from
     * the start, so a commit from another Pond process can't land between the read and the
     * write. A failed change forgets the content hash, so the file is read again.
     */
    underWriteLock<T>(db: Db, root: string, change: () => T): T {
      try {
        return db.$raw.transaction(change).immediate();
      } catch (error) {
        forget(db, root);
        throw error;
      }
    },
  };
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
