import { createHash, randomUUID } from "node:crypto";
import { renameSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type {
  ObjectBody,
  ObjectListing,
  ObjectStore,
  SqlDatabase,
  SqlStatement,
  SqlResult,
  StoredObject,
  WriteCondition,
} from "./ports";

type Value = string | number | null;

const UserVersion = z.object({ user_version: z.number() });

/** A D1-shaped database over Node's built-in SQLite. */
export function createSqliteDatabase(
  path: string,
  migrations: Array<string> = [],
): SqlDatabase {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const applied = UserVersion.parse(
    db.prepare("PRAGMA user_version").get(),
  ).user_version;
  migrations.forEach((sql, index) => {
    if (index < applied) return;
    db.exec(`BEGIN; ${sql}; PRAGMA user_version = ${index + 1}; COMMIT;`);
  });

  /** What each statement runs, so a batch can run them with nothing in between. */
  const runs = new WeakMap<SqlStatement, () => SqlResult>();

  function statement(sql: string, values: Array<Value>): SqlStatement {
    const runNow = (): SqlResult => {
      const result = db.prepare(sql).run(...values);
      return { meta: { changes: Number(result.changes) } };
    };
    const prepared: SqlStatement = {
      bind: (...next) => statement(sql, next),
      async first() {
        return db.prepare(sql).get(...values) ?? null;
      },
      async all() {
        return { results: db.prepare(sql).all(...values) };
      },
      async run() {
        return runNow();
      },
    };
    runs.set(prepared, runNow);
    return prepared;
  }

  return {
    prepare: (sql) => statement(sql, []),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((item) => {
          const runNow = runs.get(item);
          if (!runNow) throw new Error("This statement is another database's.");
          return runNow();
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function bytesEtag(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileEtag(info: Stats): string {
  return `${info.mtimeMs}-${info.size}`;
}

function allows(condition: WriteCondition, etag: string | null): boolean {
  const matches = (wanted: string) =>
    etag !== null && (wanted === "*" || wanted === etag);
  return "etagMatches" in condition
    ? matches(condition.etagMatches)
    : !matches(condition.etagDoesNotMatch);
}

function bodyOf(key: string, bytes: Uint8Array): ObjectBody {
  return {
    key,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

function listFrom(
  keys: Array<StoredObject>,
  options: {
    prefix?: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
  },
): ObjectListing {
  const prefix = options.prefix ?? "";
  const limit = options.limit ?? 1000;
  const start = Number(options.cursor ?? "0");
  const objects: Array<StoredObject> = [];
  const folders = new Set<string>();
  const matching = keys
    .filter((object) => object.key.startsWith(prefix))
    .sort((a, b) => a.key.localeCompare(b.key));
  for (const object of matching) {
    const rest = object.key.slice(prefix.length);
    const cut = options.delimiter ? rest.indexOf(options.delimiter) : -1;
    if (cut >= 0) folders.add(prefix + rest.slice(0, cut + 1));
    else objects.push(object);
  }
  const page = objects.slice(start, start + limit);
  const truncated = start + limit < objects.length;
  return {
    objects: page,
    delimitedPrefixes: start === 0 ? [...folders].sort() : [],
    truncated,
    cursor: truncated ? String(start + limit) : undefined,
  };
}

/** An R2-shaped store in memory, for tests. */
export function createMemoryObjects(): ObjectStore & {
  objects: Map<string, Uint8Array>;
} {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async get(key) {
      const found = objects.get(key);
      return found ? bodyOf(key, found) : null;
    },
    async head(key) {
      const found = objects.get(key);
      return found
        ? { key, size: found.byteLength, etag: bytesEtag(found) }
        : null;
    },
    async put(key, value, options) {
      const found = objects.get(key);
      if (
        options?.onlyIf &&
        !allows(options.onlyIf, found ? bytesEtag(found) : null)
      )
        return null;
      objects.set(key, value.slice());
      return { key, size: value.byteLength };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys])
        objects.delete(key);
    },
    async list(options) {
      return listFrom(
        [...objects].map(([key, bytes]) => ({ key, size: bytes.byteLength })),
        options,
      );
    },
  };
}

async function walk(
  folder: string,
  prefix: string,
  into: Array<StoredObject>,
): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of entries) {
    if (entry.name.endsWith(".partial")) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await walk(path, `${prefix}${entry.name}/`, into);
    else
      into.push({
        key: `${prefix}${entry.name}`,
        size: (await stat(path)).size,
      });
  }
}

/** An R2-shaped store in a folder, for a server you host yourself. */
export function createFolderObjects(root: string): ObjectStore {
  const pathOf = (key: string) => join(root, ...key.split("/"));

  return {
    async get(key) {
      const bytes = await readFile(pathOf(key)).catch(() => null);
      return bytes ? bodyOf(key, new Uint8Array(bytes)) : null;
    },
    async head(key) {
      const info = await stat(pathOf(key)).catch(() => null);
      return info?.isFile()
        ? { key, size: info.size, etag: fileEtag(info) }
        : null;
    },
    async put(key, value, options) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      /** Its own name per write, so two writes of one key never rename the same file. */
      const partial = `${path}.${randomUUID()}.partial`;
      await writeFile(partial, value);
      /** Checked and renamed without a pause, so no other write of this key lands in between. */
      const info = statSync(path, { throwIfNoEntry: false });
      if (
        options?.onlyIf &&
        !allows(options.onlyIf, info ? fileEtag(info) : null)
      ) {
        await rm(partial, { force: true });
        return null;
      }
      renameSync(partial, path);
      return { key, size: value.byteLength };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys])
        await rm(pathOf(key), { force: true });
    },
    async list(options) {
      const prefix = options.prefix ?? "";
      if (prefix !== "" && !prefix.endsWith("/"))
        throw new Error("Folder listings need a prefix that ends in /.");
      const found: Array<StoredObject> = [];
      if (options.delimiter === "/") {
        const folder = pathOf(prefix.replace(/\/$/, ""));
        const entries = await readdir(folder, { withFileTypes: true }).catch(
          () => [],
        );
        const folders: Array<string> = [];
        for (const entry of entries) {
          if (entry.name.endsWith(".partial")) continue;
          if (entry.isDirectory()) folders.push(`${prefix}${entry.name}/`);
          else
            found.push({
              key: `${prefix}${entry.name}`,
              size: (await stat(join(folder, entry.name))).size,
            });
        }
        const listing = listFrom(found, { ...options, delimiter: undefined });
        return {
          ...listing,
          delimitedPrefixes: options.cursor ? [] : folders.sort(),
        };
      }
      await walk(
        pathOf(prefix.replace(/\/$/, "")) + (prefix ? "" : sep),
        prefix,
        found,
      );
      return listFrom(found, options);
    },
  };
}
