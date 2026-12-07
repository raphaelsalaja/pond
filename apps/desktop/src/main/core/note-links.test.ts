import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { writeNote } from "./note-file";
import { notesMentioning } from "./note-links";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seed(id: string, savedAt: number): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      savedAt: new Date(savedAt),
    })
    .run();
}

async function mentions(id: string): Promise<Array<string>> {
  return notesMentioning(await getDb(), id);
}

describe.skipIf(!nativeSqliteAvailable())("Notes that mention a Save", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-note-links-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("follows a Note as it adds and removes a link to the Save", async () => {
    await seed("target", 1);
    await seed("older", 2);
    await seed("newer", 3);
    expect(await mentions("target")).toEqual([]);

    await writeNote("older", {
      kind: "body",
      markdown:
        "See [Target](pond://item/target) twice: [again](pond://item/target)",
    });
    await writeNote("newer", {
      kind: "body",
      markdown: "[[Target]](pond://item/target?library=lib)",
    });
    expect(await mentions("target")).toEqual(["newer", "older"]);

    await writeNote("older", { kind: "body", markdown: "No links now" });
    expect(await mentions("target")).toEqual(["newer"]);
  });

  it("skips deleted Notes, the Save itself and links to a longer id", async () => {
    await seed("target", 1);
    await seed("self", 2);
    await seed("longer", 3);
    await seed("trashed", 4);
    await writeNote("target", {
      kind: "body",
      markdown: "[Me](pond://item/target)",
    });
    await writeNote("longer", {
      kind: "body",
      markdown: "[Other](pond://item/target2)",
    });
    await writeNote("trashed", {
      kind: "body",
      markdown: "[Target](pond://item/target)",
    });
    const db = await getDb();
    db.update(saves)
      .set({ deletedAt: new Date(5) })
      .where(eq(saves.id, "trashed"))
      .run();
    expect(await mentions("target")).toEqual([]);
  });

  it("matches ids with LIKE wildcards literally", async () => {
    await seed("a_b", 1);
    await seed("axb", 2);
    await seed("note", 3);
    await writeNote("note", {
      kind: "body",
      markdown: "[X](pond://item/axb)",
    });
    expect(await mentions("a_b")).toEqual([]);
    expect(await mentions("axb")).toEqual(["note"]);
  });
});
