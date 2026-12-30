import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../database/client";
import { migratePond } from "../database/migrations";
import { ENRICHMENT_FILE, INFO_FILE } from "../lib/library-format";
import { saveDirIn } from "../paths";
import {
  backfillEnrichmentSidecars,
  readEnrichmentSidecar,
} from "./enrichment-sidecar";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

interface TestLibrary {
  root: string;
  sqlite: Database.Database;
}

/** A Save that has a blurhash, with its record in the Library and no sidecar yet. */
function addEnriched(library: TestLibrary, id: string, blurhash: string) {
  mkdirSync(saveDirIn(library.root, id), { recursive: true });
  writeFileSync(join(saveDirIn(library.root, id), INFO_FILE), "{}");
  library.sqlite
    .prepare(
      "INSERT INTO saves (id, source, source_id, url, blurhash) VALUES (?, 'local', ?, '', ?)",
    )
    .run(id, id, blurhash);
}

function sidecar(library: TestLibrary, id: string) {
  return join(saveDirIn(library.root, id), ENRICHMENT_FILE);
}

describe.skipIf(!nativeSqliteAvailable())(
  "the enrichment sidecar backfill",
  () => {
    let dir: string;
    let libraries: Array<TestLibrary>;

    function open(name: string): TestLibrary {
      const root = join(dir, name);
      mkdirSync(root, { recursive: true });
      const sqlite = new Database(":memory:");
      migratePond(sqlite);
      const library = { root, sqlite };
      libraries.push(library);
      return library;
    }

    const backfill = (library: TestLibrary) =>
      backfillEnrichmentSidecars({
        db: wrapSqlite(library.sqlite),
        paths: { libraryRoot: library.root },
      });

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "pond-sidecar-backfill-"));
      libraries = [];
    });

    afterEach(() => {
      for (const library of libraries) {
        if (library.sqlite.open) library.sqlite.close();
      }
      rmSync(dir, { recursive: true, force: true });
    });

    it("writes each sidecar into the Library it was given", async () => {
      const one = open("One.pond");
      const two = open("Two.pond");
      addEnriched(one, "save", "hash-of-one");
      addEnriched(two, "save", "hash-of-two");
      await backfill(one);
      expect(await readEnrichmentSidecar("save", one.root)).toEqual({
        blurhash: "hash-of-one",
      });
      expect(existsSync(sidecar(two, "save"))).toBe(false);
      await backfill(two);
      expect(await readEnrichmentSidecar("save", two.root)).toEqual({
        blurhash: "hash-of-two",
      });
    });
  },
);
