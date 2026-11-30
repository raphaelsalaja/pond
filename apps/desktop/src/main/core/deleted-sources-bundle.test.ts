import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deletedSourceIds } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import {
  deletedSourcesDir,
  mergeDeletedSources,
} from "./deleted-sources-bundle";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const roots: Array<string> = [];
const opened: Array<Database.Database> = [];

afterEach(async () => {
  for (const db of opened.splice(0)) db.close();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function library() {
  const root = await mkdtemp(join(tmpdir(), "pond-deleted-sources-"));
  roots.push(root);
  return root;
}

/** One computer's index for the Library. */
function index() {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  return wrapSqlite(raw);
}

async function writeTombstones(
  root: string,
  name: string,
  data: ReadonlyArray<unknown>,
) {
  await mkdir(deletedSourcesDir(root), { recursive: true });
  await writeFile(
    join(deletedSourcesDir(root), name),
    JSON.stringify({ schemaVersion: 1, updatedAt: 1, data }),
  );
}

async function readTombstones(root: string, deviceId: string) {
  const contents = await readFile(
    join(deletedSourcesDir(root), `${deviceId}.json`),
    "utf8",
  );
  return z.object({ data: z.json() }).parse(JSON.parse(contents)).data;
}

describe.skipIf(!nativeAvailable())("deleted source tombstones", () => {
  it("carries a purge on one computer into the other computer's index", async () => {
    const root = await library();
    const a = index();
    const b = index();
    a.insert(deletedSourceIds)
      .values({ source: "twitter", sourceId: "1" })
      .run();

    expect(mergeDeletedSources({ db: a, root, deviceId: "mac-a" })).toEqual({
      imported: 0,
      exported: 1,
    });
    expect(mergeDeletedSources({ db: b, root, deviceId: "mac-b" })).toEqual({
      imported: 1,
      exported: 1,
    });

    expect(b.select().from(deletedSourceIds).all()).toEqual([
      { source: "twitter", sourceId: "1", incomplete: false },
    ]);
    expect(await readTombstones(root, "mac-b")).toEqual([
      { source: "twitter", sourceId: "1" },
    ]);
  });

  it("restores every tombstone into a rebuilt index without rewriting its file", async () => {
    const root = await library();
    await writeTombstones(root, "mac-a.json", [
      { source: "twitter", sourceId: "1" },
      { source: "instagram", sourceId: "post" },
    ]);
    await writeTombstones(root, "mac-b.json", [
      { source: "twitter", sourceId: "1" },
      { source: "github", sourceId: "repo" },
    ]);
    const rebuilt = index();

    mergeDeletedSources({ db: rebuilt, root, deviceId: "mac-a" });

    expect(
      rebuilt
        .select()
        .from(deletedSourceIds)
        .all()
        .map((key) => `${key.source}:${key.sourceId}`)
        .sort(),
    ).toEqual(["github:repo", "instagram:post", "twitter:1"]);
    expect(
      mergeDeletedSources({ db: rebuilt, root, deviceId: "mac-a" }),
    ).toEqual({ imported: 0, exported: 0 });
  });

  it("writes only its own file and skips placeholders and malformed entries", async () => {
    const root = await library();
    await writeTombstones(root, "mac-b.json", [
      { source: "twitter", sourceId: "1" },
      { source: "twitter" },
      "not a key",
    ]);
    await writeTombstones(root, ".mac-c.json.icloud", [
      { source: "twitter", sourceId: "evicted" },
    ]);
    const before = await readFile(
      join(deletedSourcesDir(root), "mac-b.json"),
      "utf8",
    );
    const db = index();

    mergeDeletedSources({ db, root, deviceId: "mac-a" });

    expect(db.select().from(deletedSourceIds).all()).toEqual([
      { source: "twitter", sourceId: "1", incomplete: false },
    ]);
    expect(
      await readFile(join(deletedSourcesDir(root), "mac-b.json"), "utf8"),
    ).toBe(before);
    expect((await readdir(deletedSourcesDir(root))).sort()).toEqual([
      ".mac-c.json.icloud",
      "mac-a.json",
      "mac-b.json",
    ]);
  });

  it("leaves a Library without tombstones untouched", async () => {
    const root = await library();

    expect(
      mergeDeletedSources({ db: index(), root, deviceId: "mac-a" }),
    ).toEqual({ imported: 0, exported: 0 });
    expect(await readdir(root)).toEqual([]);
  });

  it("carries an unfinished deletion and lets a finished one win", async () => {
    const root = await library();
    await writeTombstones(root, "mac-b.json", [
      { source: "twitter", sourceId: "dying", incomplete: true },
      { source: "twitter", sourceId: "both", incomplete: true },
    ]);
    await writeTombstones(root, "mac-c.json", [
      { source: "twitter", sourceId: "both" },
    ]);
    const db = index();

    mergeDeletedSources({ db, root, deviceId: "mac-a" });

    expect(
      db
        .select()
        .from(deletedSourceIds)
        .all()
        .sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    ).toEqual([
      { source: "twitter", sourceId: "both", incomplete: false },
      { source: "twitter", sourceId: "dying", incomplete: true },
    ]);
    expect(await readTombstones(root, "mac-a")).toEqual([
      { source: "twitter", sourceId: "both" },
      { source: "twitter", sourceId: "dying", incomplete: true },
    ]);
  });

  it("rewrites its own file when a tombstone becomes complete", async () => {
    const root = await library();
    const db = index();
    db.insert(deletedSourceIds)
      .values({ source: "twitter", sourceId: "1", incomplete: true })
      .run();
    mergeDeletedSources({ db, root, deviceId: "mac-a" });
    db.update(deletedSourceIds).set({ incomplete: false }).run();

    expect(mergeDeletedSources({ db, root, deviceId: "mac-a" })).toEqual({
      imported: 0,
      exported: 1,
    });
    expect(await readTombstones(root, "mac-a")).toEqual([
      { source: "twitter", sourceId: "1" },
    ]);
    expect(
      mergeDeletedSources({ db: index(), root, deviceId: "mac-b" }),
    ).toMatchObject({ imported: 1 });
  });
});
