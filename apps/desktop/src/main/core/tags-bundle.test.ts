import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import { rotateBundleBackups } from "../lib/library-config";
import {
  hydrateTagsBundle,
  reloadTagsBundle,
  writeTagsBundle,
} from "./tags-bundle";

function available() {
  try {
    const db = new Database(":memory:");
    db.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}
const roots: Array<string> = [];
const dbs: Array<Database.Database> = [];
afterEach(() => {
  for (const db of dbs.splice(0)) {
    db.close();
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});
function db() {
  const raw = new Database(":memory:");
  raw.pragma("foreign_keys = ON");
  dbs.push(raw);
  initializePondSchema(raw, () => false);
  return Object.assign(
    drizzle(raw, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: raw },
  );
}
function library() {
  const root = mkdtempSync(join(tmpdir(), "pond-tags-"));
  roots.push(root);
  return root;
}
type Index = ReturnType<typeof db>;
const NameRows = z.array(z.object({ name: z.string() }));
function tagNames(index: Index): Array<string> {
  return NameRows.parse(
    index.$raw.prepare("select name from tags order by name").all(),
  ).map((row) => row.name);
}
function members(index: Index): Array<unknown> {
  return index.$raw
    .prepare("select tag_id, group_id from tag_group_members order by tag_id")
    .all();
}
const BundleNames = z.object({ data: z.object({ tags: NameRows }) });
function bundleNames(root: string): Array<string> {
  return BundleNames.parse(
    JSON.parse(readFileSync(join(root, "tags.json"), "utf8")),
  )
    .data.tags.map((tag) => tag.name)
    .sort();
}

describe.skipIf(!available())("tags.json across indexes", () => {
  it("keeps a tag deleted on one Mac deleted when an older index opens the Library", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name) values ('t1','blue'),('t2','junk'),('t3','red')",
    );
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);
    expect(tagNames(b)).toEqual(["blue", "junk", "red"]);

    a.$raw.exec("delete from tags where id = 't2'");
    writeTagsBundle(a, root);
    hydrateTagsBundle(b, root);

    expect(tagNames(b)).toEqual(["blue", "red"]);
    expect(bundleNames(root)).toEqual(["blue", "red"]);
  });

  it("carries renames and group changes to an older index", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name) values ('t1','blue'),('t2','red'); insert into tag_groups(id,name) values ('g1','Colors'); insert into tag_group_members(tag_id,group_id) values ('t1','g1'),('t2','g1')",
    );
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec(
      "update tags set name = 'navy' where id = 't1'; delete from tag_group_members where tag_id = 't2'",
    );
    writeTagsBundle(a, root);
    hydrateTagsBundle(b, root);

    expect(tagNames(b)).toEqual(["navy", "red"]);
    expect(members(b)).toEqual([{ tag_id: "t1", group_id: "g1" }]);
  });

  it("takes a name freed and reused on the other Mac", () => {
    const root = library();
    const a = db();
    a.$raw.exec("insert into tags(id,name) values ('old','blue')");
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec(
      "delete from tags where id = 'old'; insert into tags(id,name) values ('new','blue')",
    );
    writeTagsBundle(a, root);
    hydrateTagsBundle(b, root);

    expect(b.$raw.prepare("select id from tags").all()).toEqual([
      { id: "new" },
    ]);
  });

  it("reloads a file another Mac wrote, but not its own write", () => {
    const root = library();
    const a = db();
    const b = db();
    a.$raw.exec("insert into tags(id,name) values ('t1','blue'),('t2','junk')");
    writeTagsBundle(a, root);
    hydrateTagsBundle(b, root);
    b.$raw.exec("insert into tags(id,name) values ('t3','green')");
    writeTagsBundle(b, root);

    expect(reloadTagsBundle(b, root)).toBe(false);

    hydrateTagsBundle(a, root);
    a.$raw.exec("delete from tags where id = 't2'");
    writeTagsBundle(a, root);

    expect(reloadTagsBundle(b, root)).toBe(true);
    expect(tagNames(b)).toEqual(["blue", "green"]);
  });

  it("deletes nothing when some entries can't be read", () => {
    const root = library();
    const b = db();
    b.$raw.exec("insert into tags(id,name) values ('t1','blue'),('t2','red')");
    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 1,
        data: { tags: [{ id: "t1", name: "blue" }, { id: "t2" }] },
      }),
    );

    hydrateTagsBundle(b, root);

    expect(tagNames(b)).toEqual(["blue", "red"]);
  });

  it("keeps tags the file lacks the first time an updated Pond opens the Library", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name,starred) values ('t1','navy',1); insert into tag_groups(id,name) values ('g1','Colors')",
    );
    writeTagsBundle(a, root);
    const b = db();
    b.$raw.exec(
      "insert into tags(id,name) values ('t1','blue'),('t2','red'); insert into tag_groups(id,name) values ('g2','Warm'); insert into tag_group_members(tag_id,group_id) values ('t2','g2')",
    );

    hydrateTagsBundle(b, root);

    expect(
      b.$raw.prepare("select id, name, starred from tags order by id").all(),
    ).toEqual([
      { id: "t1", name: "navy", starred: 1 },
      { id: "t2", name: "red", starred: 0 },
    ]);
    expect(members(b)).toEqual([{ tag_id: "t2", group_id: "g2" }]);
    expect(bundleNames(root)).toEqual(["navy", "red"]);

    hydrateTagsBundle(a, root);
    expect(tagNames(a)).toEqual(["navy", "red"]);
    a.$raw.exec("delete from tags where id = 't2'");
    writeTagsBundle(a, root);
    hydrateTagsBundle(b, root);
    expect(tagNames(b)).toEqual(["navy"]);
  });

  it("moves group memberships to the file's tag when both Macs made one of the same name", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name) values ('file','Blue'); insert into tag_groups(id,name) values ('file-group','Colors')",
    );
    writeTagsBundle(a, root);
    const b = db();
    b.$raw.exec(
      "insert into tags(id,name) values ('local','blue'); insert into tag_groups(id,name) values ('local-group','Colors'); insert into tag_group_members(tag_id,group_id) values ('local','local-group')",
    );

    hydrateTagsBundle(b, root);

    expect(b.$raw.prepare("select id, name from tags").all()).toEqual([
      { id: "file", name: "Blue" },
    ]);
    expect(members(b)).toEqual([{ tag_id: "file", group_id: "file-group" }]);
  });

  it("seeds a missing tags.json from the index", () => {
    const root = library();
    const b = db();
    b.$raw.exec("insert into tags(id,name) values ('t1','blue')");

    hydrateTagsBundle(b, root);

    expect(bundleNames(root)).toEqual(["blue"]);
  });

  it("applies swapped tag and group names without UNIQUE collisions", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name) values ('t1','blue'),('t2','red'); insert into tag_groups(id,name) values ('g1','Warm'),('g2','Cool')",
    );
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec(
      "update tags set name = '__tmp' where id = 't1'; update tags set name = 'blue' where id = 't2'; update tags set name = 'red' where id = 't1'; update tag_groups set name = '__tmp' where id = 'g1'; update tag_groups set name = 'Warm' where id = 'g2'; update tag_groups set name = 'Cool' where id = 'g1'",
    );
    writeTagsBundle(a, root);
    expect(reloadTagsBundle(b, root)).toBe(true);

    expect(
      b.$raw.prepare("select id, name from tags order by id").all(),
    ).toEqual([
      { id: "t1", name: "red" },
      { id: "t2", name: "blue" },
    ]);
    expect(
      b.$raw.prepare("select id, name from tag_groups order by id").all(),
    ).toEqual([
      { id: "g1", name: "Cool" },
      { id: "g2", name: "Warm" },
    ]);
  });

  it("applies a new tag taking a renamed tag's old name regardless of file order", () => {
    const root = library();
    const b = db();
    b.$raw.exec("insert into tags(id,name) values ('t2','blue')");

    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 1,
        data: {
          tags: [
            {
              id: "t1",
              name: "blue",
              description: null,
              starred: false,
              archived: false,
              lastUsedAt: null,
              usageCount: 0,
              createdAt: 1,
            },
            {
              id: "t2",
              name: "navy",
              description: null,
              starred: false,
              archived: false,
              lastUsedAt: null,
              usageCount: 0,
              createdAt: 1,
            },
          ],
          groups: [],
          members: [],
        },
      }),
    );
    hydrateTagsBundle(b, root);

    expect(
      b.$raw.prepare("select id, name from tags order by id").all(),
    ).toEqual([
      { id: "t1", name: "blue" },
      { id: "t2", name: "navy" },
    ]);
  });

  it("refuses deletions and updates when a bundle is malformed or has dangling members", () => {
    const root = library();
    const b = db();
    b.$raw.exec(
      "insert into tags(id,name,description,starred) values ('t1','blue','keep me',1); insert into tag_groups(id,name) values ('g1','Colors'); insert into tag_group_members(tag_id,group_id) values ('t1','g1')",
    );

    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 1,
        data: {
          tags: [{ id: "t1", name: "blue" }],
          groups: "invalid",
          members: [],
        },
      }),
    );
    hydrateTagsBundle(b, root);

    expect(
      b.$raw.prepare("select id, name, description, starred from tags").all(),
    ).toEqual([{ id: "t1", name: "blue", description: "keep me", starred: 1 }]);
    expect(b.$raw.prepare("select id from tag_groups").all()).toEqual([
      { id: "g1" },
    ]);
    expect(members(b)).toEqual([{ tag_id: "t1", group_id: "g1" }]);

    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 2,
        data: {
          tags: [
            {
              id: "t1",
              name: "blue",
              description: "keep me",
              starred: true,
              archived: false,
              lastUsedAt: null,
              usageCount: 0,
              createdAt: 1,
            },
          ],
          groups: [],
          members: [{ tagId: "t1", groupId: "missing-group", sortOrder: 0 }],
        },
      }),
    );
    reloadTagsBundle(b, root);

    expect(b.$raw.prepare("select id from tag_groups").all()).toEqual([
      { id: "g1" },
    ]);
  });

  it("does not seed an empty tags.json from an empty index", () => {
    const root = library();
    const b = db();

    hydrateTagsBundle(b, root);

    expect(existsSync(join(root, "tags.json"))).toBe(false);
  });

  it("skips schema-invalid backups and recovers from an older valid backup", () => {
    const root = library();
    const backupDir = join(root, "backups");
    const a = db();
    a.$raw.exec("insert into tags(id,name) values ('t1','blue')");
    writeTagsBundle(a, root);
    rotateBundleBackups(backupDir, [join(root, "tags.json")]);

    const newerBackup = join(backupDir, "9999-12-31T23-59-59-999Z");
    mkdirSync(newerBackup, { recursive: true });
    writeFileSync(
      join(newerBackup, "tags.json"),
      JSON.stringify({ schemaVersion: 1, updatedAt: 2, data: {} }),
    );
    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({ schemaVersion: 1, updatedAt: 3, data: {} }),
    );

    const b = db();
    hydrateTagsBundle(b, root, backupDir);

    expect(tagNames(b)).toEqual(["blue"]);
  });

  it("handles case-only renames and case-differing recovery names cleanly", () => {
    const root = library();
    const a = db();
    a.$raw.exec("insert into tags(id,name) values ('t1','blue')");
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec("update tags set name = 'Blue' where id = 't1'");
    writeTagsBundle(a, root);
    reloadTagsBundle(b, root);
    expect(tagNames(b)).toEqual(["Blue"]);

    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 2,
        data: {
          tags: [
            { id: "t1", name: "Blue" },
            { id: "t2", name: "blue" },
          ],
        },
      }),
    );
    reloadTagsBundle(b, root);
    expect(tagNames(b)).toEqual(["Blue", "blue"]);
  });

  it("rolls back tags and keeps the hash unadvanced when reload afterApply throws", () => {
    const root = library();
    const a = db();
    a.$raw.exec("insert into tags(id,name) values ('t1','blue')");
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec("insert into tags(id,name) values ('t2','red')");
    writeTagsBundle(a, root);

    expect(() =>
      reloadTagsBundle(b, root, () => {
        throw new Error("sync_actions failed");
      }),
    ).toThrow("sync_actions failed");
    expect(tagNames(b)).toEqual(["blue"]);

    expect(reloadTagsBundle(b, root)).toBe(true);
    expect(tagNames(b)).toEqual(["blue", "red"]);
  });

  it("removes cascaded group memberships when a grouped tag is deleted", () => {
    const root = library();
    const a = db();
    a.$raw.exec(
      "insert into tags(id,name) values ('t1','blue'),('t2','red'); insert into tag_groups(id,name) values ('g1','Colors'); insert into tag_group_members(tag_id,group_id) values ('t1','g1'),('t2','g1')",
    );
    writeTagsBundle(a, root);
    const b = db();
    hydrateTagsBundle(b, root);

    a.$raw.exec("delete from tags where id = 't2'");
    writeTagsBundle(a, root);
    expect(reloadTagsBundle(b, root)).toBe(true);
    expect(members(b)).toEqual([{ tag_id: "t1", group_id: "g1" }]);
  });

  it("recovers from a backup when tags.json has an invalid schema and skips name collisions", () => {
    const root = library();
    const backupDir = join(root, "backups");
    const a = db();
    a.$raw.exec("insert into tags(id,name) values ('t1','blue'),('t2','red')");
    writeTagsBundle(a, root);
    rotateBundleBackups(backupDir, [join(root, "tags.json")]);

    writeFileSync(
      join(root, "tags.json"),
      JSON.stringify({ schemaVersion: 1, updatedAt: 1, data: {} }),
    );
    const b = db();
    b.$raw.exec("insert into tags(id,name) values ('local-blue','blue')");

    hydrateTagsBundle(b, root, backupDir);

    expect(tagNames(b)).toEqual(["blue", "red"]);
    expect(
      b.$raw.prepare("select id, name from tags order by name").all(),
    ).toEqual([
      { id: "local-blue", name: "blue" },
      { id: "t2", name: "red" },
    ]);
  });
});
