import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { migratePond } from "../../database/migrations";
import { saveDirIn } from "../../paths";
import { ensureAssetIndex } from "../duplicates/asset-index";
import { ensureExcerptTables } from "../excerpts/excerpt-index";
import { recordDocumentText } from "./document-text";
import { createLibraryDocumentTextWorker } from "./library-document-text-worker";
import type { LibraryDocumentTextWorker } from "./library-document-text-worker";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const sha = (seed: string) => seed.padEnd(64, "0");

const Bodies = z.array(z.object({ save_id: z.string(), body: z.string() }));

interface TestLibrary {
  root: string;
  db: Database.Database;
  /** The files this Library's worker was asked to read. */
  read: Array<string>;
  /** The Saves whose embedding the worker asked to have made again. */
  reembedded: Array<string>;
  worker: LibraryDocumentTextWorker;
}

/** The document text the Library's index holds. */
function bodies(library: TestLibrary) {
  return Bodies.parse(
    library.db
      .prepare(
        "SELECT save_id, body FROM save_document_text WHERE status = 'ok' ORDER BY save_id",
      )
      .all(),
  );
}

describe.skipIf(!nativeSqliteAvailable())(
  "a Library's document text worker",
  () => {
    let dir: string;
    let libraries: Array<TestLibrary>;
    let paused: boolean;

    function open(name: string): TestLibrary {
      const root = join(dir, name);
      mkdirSync(root, { recursive: true });
      const db = new Database(":memory:");
      migratePond(db);
      ensureAssetIndex(db);
      ensureExcerptTables(db);
      const read: Array<string> = [];
      const reembedded: Array<string> = [];
      const worker = createLibraryDocumentTextWorker({
        library: { db: { $raw: db }, paths: { libraryRoot: root } },
        extract: async (path) => {
          read.push(path);
          return { status: "ok", text: `text of ${name}` };
        },
        onText: async (saveId) => {
          reembedded.push(saveId);
        },
        paused: () => paused,
      });
      const library = { root, db, read, reembedded, worker };
      libraries.push(library);
      return library;
    }

    function addPdf(library: TestLibrary, id: string) {
      mkdirSync(saveDirIn(library.root, id), { recursive: true });
      writeFileSync(join(saveDirIn(library.root, id), "paper.pdf"), "pdf");
      library.db
        .prepare(
          "INSERT INTO saves (id, source, source_id, url, title, files) VALUES (?, 'local', ?, '', 'paper', ?)",
        )
        .run(
          id,
          id,
          JSON.stringify([
            { path: "paper.pdf", kind: "document", sha256: sha(id), size: 3 },
          ]),
        );
    }

    /** Runs batches until the worker has nothing left, as its timer would. */
    async function drain(library: TestLibrary) {
      for (let batch = 0; batch < 10; batch += 1) await library.worker.run();
    }

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "pond-document-text-worker-"));
      libraries = [];
      paused = false;
    });

    afterEach(() => {
      for (const library of libraries) {
        library.worker.stop();
        library.db.close();
      }
      rmSync(dir, { recursive: true, force: true });
    });

    it("reads the documents of the Library it was made for", async () => {
      const one = open("One.pond");
      const two = open("Two.pond");
      addPdf(one, "save");
      addPdf(two, "save");
      await drain(one);
      expect(one.read).toEqual([
        join(saveDirIn(one.root, "save"), "paper.pdf"),
      ]);
      expect(bodies(one)).toEqual([
        { save_id: "save", body: "text of One.pond" },
      ]);
      expect(one.reembedded).toEqual(["save"]);
      /** The other Library's worker hasn't run, and nothing was written to its index. */
      expect(two.read).toEqual([]);
      expect(bodies(two)).toEqual([]);
      await drain(two);
      expect(bodies(two)).toEqual([
        { save_id: "save", body: "text of Two.pond" },
      ]);
    });

    it("clears text whose PDF is gone once per Library, not once per app", async () => {
      const one = open("One.pond");
      const two = open("Two.pond");
      for (const library of [one, two]) {
        library.db
          .prepare(
            "INSERT INTO saves (id, source, source_id, url, files) VALUES ('emptied', 'local', 'emptied', '', '[]')",
          )
          .run();
        recordDocumentText(library.db, {
          saveId: "emptied",
          source: sha("emptied"),
          status: "ok",
          body: "words that are gone",
        });
      }
      await drain(one);
      expect([bodies(one).length, bodies(two).length]).toEqual([0, 1]);
      await drain(two);
      expect(bodies(two)).toEqual([]);
    });

    it("waits while the computer is busy, and does nothing once stopped", async () => {
      const one = open("One.pond");
      addPdf(one, "save");
      paused = true;
      await drain(one);
      expect(one.read).toEqual([]);
      paused = false;
      one.worker.stop();
      await drain(one);
      expect(one.read).toEqual([]);
      expect(bodies(one)).toEqual([]);
    });
  },
);
