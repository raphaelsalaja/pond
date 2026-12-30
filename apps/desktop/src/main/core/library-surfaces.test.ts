import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { outsideLibrary } from "../database/guest";
import { closeDb, getDb, openLibrary, setLibraryHost } from "../db";
import { loadFileRingSnapshot } from "../ipc/file-ring-overlay";
import { loadQuickCaptureContents } from "../ipc/quick-capture-overlay";
import { invalidatePaths, resolvePaths } from "../paths";
import { loadTrayContents } from "../tray-menu";
import { createFolder } from "./folders";
import { inOpenLibrary } from "./open-library";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeAvailable())(
  "what the app shows outside the Library window",
  () => {
    let root = "";
    let appData = "";
    let first = "";
    let next = "";

    beforeEach(async () => {
      root = mkdtempSync(join(tmpdir(), "pond-surfaces-"));
      vi.stubEnv("POND_SANDBOX", root);
      appData = sandboxAppPaths(root).userData;
      first = join(root, "Open.pond");
      next = join(root, "Next.pond");
      invalidatePaths();
      resolvePaths(first, appData);
      await getDb();
      await createFolder({ name: "Only in Open" });
    });

    afterEach(() => {
      closeDb();
      setLibraryHost("agent");
      invalidatePaths();
      vi.unstubAllEnvs();
      try {
        rmSync(root, { recursive: true, force: true });
      } catch (error) {
        /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
        if (process.platform !== "win32") throw error;
      }
    });

    /** Runs `read` from code still inside the first Library after the window has moved to the next. */
    async function fromTheClosedLibrary<T>(read: () => Promise<T>): Promise<T> {
      return inOpenLibrary(async () => {
        await outsideLibrary(async () => {
          closeDb();
          invalidatePaths();
          resolvePaths(next, appData);
          await getDb();
          await createFolder({ name: "Only in Next" });
        });
        return read();
      });
    }

    it("fills the File To ring from the Library shown now", async () => {
      const snapshot = await fromTheClosedLibrary(loadFileRingSnapshot);

      expect(snapshot.folders.map((folder) => folder.name)).toEqual([
        "Only in Next",
      ]);
    });

    it("fills Quick Capture from the Library shown now", async () => {
      const [, folders] = await fromTheClosedLibrary(loadQuickCaptureContents);

      expect(folders.map((folder) => folder.name)).toEqual(["Only in Next"]);
    });

    it("fills the menu bar menu from the Library shown now", async () => {
      /** Read from the Library that closed, the count throws on its closed index. */
      const [status] = await fromTheClosedLibrary(() => loadTrayContents(0));

      expect(status).toMatchObject({ active: 0, ingesting: 0 });
    });

    it("opens the Library the window shows at launch, with its paths and index together", async () => {
      closeDb();

      const opened = await openLibrary();

      expect(opened.paths.libraryRoot).toBe(first);
      expect(opened.db.$raw.open).toBe(true);
      expect(await getDb()).toBe(opened.db);
    });
  },
);
