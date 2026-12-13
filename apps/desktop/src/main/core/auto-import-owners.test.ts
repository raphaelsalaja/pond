import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { claimLoggedImports } from "./auto-import-owners";
import { createManualSave } from "./manual-import";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function ownerOf(id: string): Promise<string | null | undefined> {
  const db = await getDb();
  return db
    .select({ accountId: saves.accountId })
    .from(saves)
    .where(eq(saves.id, id))
    .get()?.accountId;
}

async function saveNamed(
  title: string,
  input: { importedFrom?: "watched-folder"; accountId?: string } = {},
): Promise<string> {
  const created = await createManualSave({
    title,
    description: title,
    ...input,
  });
  if (!created.ok) throw new Error(created.error);
  return created.id;
}

describe.skipIf(!nativeSqliteAvailable())("claimLoggedImports", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-auto-import-owners-"));
    invalidatePaths();
    resolvePaths(join(dir, "Owners.pond"), dir);
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      /** Windows keeps the closed SQLite files locked until the process exits. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("gives logged imports their folder and leaves every other Save alone", async () => {
    const earlier = await saveNamed("Earlier", {
      importedFrom: "watched-folder",
    });
    const owned = await saveNamed("Owned", {
      importedFrom: "watched-folder",
      accountId: "folder-inspiration",
    });
    const dropped = await saveNamed("Dropped");

    const claimed = await claimLoggedImports([
      {
        id: "folder-screenshots",
        history: [
          { ok: true, id: earlier },
          { ok: true, id: owned },
          { ok: true, id: dropped },
          { ok: false },
        ],
      },
    ]);

    expect(claimed).toBe(1);
    expect(await ownerOf(earlier)).toBe("folder-screenshots");
    expect(await ownerOf(owned)).toBe("folder-inspiration");
    expect(await ownerOf(dropped)).toBeNull();
    expect(await claimLoggedImports([])).toBe(0);
  });
});
