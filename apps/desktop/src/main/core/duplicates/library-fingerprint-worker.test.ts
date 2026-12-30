import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratePond } from "../../database/migrations";
import { saveDirIn } from "../../paths";
import { ensureAssetIndex } from "./asset-index";
import type { FingerprintOutcome } from "./fingerprint-compute";
import {
  FINGERPRINT_ALGORITHMS,
  fingerprintIndexStatus,
  recordFingerprint,
} from "./fingerprints";
import { createLibraryFingerprintWorker } from "./library-fingerprint-worker";
import type { LibraryFingerprintWorker } from "./library-fingerprint-worker";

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

interface TestLibrary {
  root: string;
  db: Database.Database;
  /** The files this Library's worker was asked to fingerprint. */
  computed: Array<string>;
  worker: LibraryFingerprintWorker;
}

/** How many fingerprints the Library's index holds. */
function left(library: TestLibrary) {
  return library.db.prepare("SELECT 1 FROM asset_fingerprints").all().length;
}

describe.skipIf(!nativeSqliteAvailable())(
  "a Library's fingerprint worker",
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
      const computed: Array<string> = [];
      const worker = createLibraryFingerprintWorker({
        library: { db: { $raw: db }, paths: { libraryRoot: root } },
        compute: async (_, path): Promise<FingerprintOutcome> => {
          computed.push(path);
          return { status: "ok", value: new Uint8Array(16).fill(1) };
        },
        paused: () => paused,
      });
      const library = { root, db, computed, worker };
      libraries.push(library);
      return library;
    }

    function addSave(library: TestLibrary, id: string, seed: string) {
      mkdirSync(saveDirIn(library.root, id), { recursive: true });
      writeFileSync(
        join(saveDirIn(library.root, id), "a.png"),
        Buffer.alloc(4, 1),
      );
      library.db
        .prepare(
          "INSERT INTO saves (id, source, source_id, url, files) VALUES (?, 'local', ?, '', ?)",
        )
        .run(
          id,
          id,
          JSON.stringify([
            { path: "a.png", kind: "image", sha256: sha(seed), size: 4 },
          ]),
        );
    }

    /** Runs batches until the worker has nothing left, as its timer would. */
    async function drain(library: TestLibrary) {
      for (let batch = 0; batch < 20; batch += 1) await library.worker.run();
    }

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "pond-fingerprint-worker-"));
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

    it("fingerprints the files of the Library it was made for", async () => {
      const one = open("One.pond");
      const two = open("Two.pond");
      addSave(one, "save", "a");
      addSave(two, "save", "b");
      await drain(one);
      expect(one.computed).toEqual([
        join(saveDirIn(one.root, "save"), "a.png"),
      ]);
      expect(fingerprintIndexStatus(one.db)).toMatchObject({
        assets: 1,
        fingerprinted: 1,
      });
      /** The other Library's worker hasn't run, and nothing was written to its index. */
      expect(two.computed).toEqual([]);
      expect(fingerprintIndexStatus(two.db)).toMatchObject({
        fingerprinted: 0,
      });
      await drain(two);
      expect(two.computed).toEqual([
        join(saveDirIn(two.root, "save"), "a.png"),
      ]);
    });

    it("clears fingerprints no file has any more once per Library, not once per app", async () => {
      const one = open("One.pond");
      const two = open("Two.pond");
      for (const library of [one, two]) {
        recordFingerprint(library.db, {
          sha256: sha("gone"),
          algorithm: FINGERPRINT_ALGORITHMS.image,
          status: "ok",
          value: new Uint8Array(16),
          now: 1,
        });
      }
      await drain(one);
      expect(left(one)).toBe(0);
      expect(left(two)).toBe(1);
      await drain(two);
      expect(left(two)).toBe(0);
    });

    it("waits while the computer is busy, and does nothing once stopped", async () => {
      const one = open("One.pond");
      addSave(one, "save", "a");
      paused = true;
      await drain(one);
      expect(one.computed).toEqual([]);
      paused = false;
      one.worker.stop();
      await drain(one);
      expect(one.computed).toEqual([]);
      expect(fingerprintIndexStatus(one.db)).toMatchObject({
        fingerprinted: 0,
      });
    });
  },
);
