import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { guestLibrary, outsideLibrary } from "../database/guest";
import { closeDb, getDb, setLibraryHost } from "../db";
import { apiRuntime, inLibrary } from "../http/api-runtime";
import { listenApi } from "../http/server";
import { inWindowLibrary } from "../ipc/helpers";
import { requestNative } from "../native/client";
import { startNativeServer, stopNativeServer } from "../native/server";
import { invalidatePaths, resolvePaths } from "../paths";
import { createTrayController } from "../tray-controller";
import { createCaptureQueue } from "./capture-queue";
import {
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "./library-transfers";
import { createMutationQueue } from "./mutation-queue";
import {
  createLockPassword,
  currentLibraryKey,
  lockNotesNow,
} from "./note-lock/session";
import {
  currentLibrary,
  inKeptLibrary,
  inOpenLibrary,
  libraryJob,
} from "./open-library";
import { reconcileLibrary } from "./scan";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** The Library the running code has entered, or null when it is in none. */
function entered(): string | null {
  return guestLibrary.getStore()?.paths.libraryRoot ?? null;
}

describe.skipIf(!nativeAvailable())(
  "work that outlives the Library it started in",
  () => {
    let root = "";
    let appData = "";
    let first = "";
    let next = "";

    beforeEach(async () => {
      root = mkdtempSync(join(tmpdir(), "pond-boundaries-"));
      vi.stubEnv("POND_SANDBOX", root);
      appData = sandboxAppPaths(root).userData;
      first = join(root, "Open.pond");
      next = join(root, "Next.pond");
      invalidatePaths();
      resolvePaths(first, appData);
      await getDb();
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

    /** What a Library switch does to the index and the paths. */
    async function switchLibrary(): Promise<void> {
      closeDb();
      invalidatePaths();
      resolvePaths(next, appData);
      await getDb();
    }

    it("answers a Local API request from the Library open now, after a restart asked for from another", async () => {
      const hono = new Hono().get("/where", async (context) =>
        context.json({
          inherited: entered(),
          library: await inLibrary(apiRuntime, undefined, "read", async () =>
            entered(),
          ),
        }),
      );
      const server = await inOpenLibrary(() => listenApi(hono, "127.0.0.1", 0));
      try {
        await switchLibrary();
        const reply = await fetch(`http://127.0.0.1:${server.port}/where`);

        expect(await reply.json()).toEqual({ inherited: null, library: next });
      } finally {
        await server.close();
      }
    });

    it("answers a native socket request in the Library shown now, after the socket was opened from another", async () => {
      const path =
        process.platform === "win32"
          ? String.raw`\\.\pipe\pond-boundaries-${process.pid}`
          : join(root, "native.sock");
      const seen: Array<string | null> = [];
      const server = await inOpenLibrary(() =>
        startNativeServer({
          path,
          dispatch: async () => {
            seen.push(entered());
            return { ok: true, data: {} };
          },
        }),
      );
      try {
        await switchLibrary();
        await requestNative(path, { type: "hello" }, 5000);

        expect(seen).toEqual([next]);
      } finally {
        await stopNativeServer(server);
      }
    });

    it("refreshes the menu bar icon in no Library, after an edit in one asked for it", async () => {
      const builds: Array<string | null> = [];
      const refreshed = Promise.withResolvers<void>();
      const controller = createTrayController<null, null>({
        create: () => ({
          async build() {
            builds.push(entered());
            if (builds.length === 2) refreshed.resolve();
            return null;
          },
          apply: () => false,
          destroy() {},
        }),
        warn() {},
        refreshDelayMs: 0,
        busyPollMs: 1000,
      });

      await inOpenLibrary(async () => {
        await controller.show(null);
        controller.queueRefresh();
      });
      await switchLibrary();
      await refreshed.promise;

      expect(builds).toEqual([null, null]);
    });

    it("keeps a scheduled job in the Library shown when it started, and starts the next run in the one shown then", async () => {
      const opened = await getDb();
      const switched = Promise.withResolvers<void>();
      const runs: Array<{ root: string | null; open: boolean }> = [];
      const job = libraryJob(async () => {
        await switched.promise;
        runs.push({ root: entered(), open: (await getDb()).$raw.open });
      });

      const early = job();
      await switchLibrary();
      switched.resolve();
      await early;
      await job();

      expect(opened.$raw.open).toBe(false);
      expect(runs).toEqual([
        { root: first, open: false },
        { root: next, open: true },
      ]);
    });

    it("ends a scan cut short by a switch, and never starts it over in the Library that closed", async () => {
      const scan = inOpenLibrary(reconcileLibrary);
      const ended = expect(scan).rejects.toThrow(
        "The Library closed before its scan ended.",
      );
      /** Long enough for the scan to start, and too short for its first read of the folder to end. */
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();

      await stopLibraryTransfers("interrupt");
      await switchLibrary();
      resumeLibraryTransfers();

      await ended;
    });

    it("gives no Lock Key to a caller whose Library closed, and leaves the open Library's key alone", async () => {
      const late = await inOpenLibrary(async () => {
        await outsideLibrary(async () => {
          await switchLibrary();
          await createLockPassword("correct horse battery staple");
        });
        return currentLibraryKey();
      });

      try {
        expect(late).toBeNull();
        expect(currentLibraryKey()).not.toBeNull();
      } finally {
        lockNotesNow();
      }
    });

    it("runs each queued edit in the Library of whoever queued it", async () => {
      const queue = createMutationQueue();
      const seen: Array<string | null> = [];

      const outside = queue.run(async () => {
        seen.push(entered());
      });
      const inside = inOpenLibrary(() =>
        queue.run(async () => {
          seen.push(entered());
        }),
      );
      await Promise.all([outside, inside]);

      expect(seen).toEqual([null, first]);
    });

    it("runs a queued capture in the Library that accepted it", async () => {
      const seen: Array<string | null> = [];
      const queue = createCaptureQueue({
        root: () => first,
        process: async (_item, _metadata, id) => {
          seen.push(entered());
          return { id };
        },
        transfer: async (operation) => operation(),
      });

      await inOpenLibrary(() =>
        queue.accept({
          id: "capture",
          metadata: { tags: [], folderIds: [] },
          items: [{ kind: "url", url: "https://example.com/one" }],
        }),
      );
      await queue.idle();

      expect(seen).toEqual([first]);
    });

    it("runs woken background work in the Library it kept, from outside any and from another", async () => {
      const kept = await inOpenLibrary(currentLibrary);
      await switchLibrary();

      const fromNone = await outsideLibrary(() =>
        inKeptLibrary(kept, async () => entered()),
      );
      const fromNext = await inOpenLibrary(() =>
        inKeptLibrary(kept, async () => entered()),
      );

      expect([fromNone, fromNext]).toEqual([first, first]);
    });

    it("runs a window's call in the Library shown now, when its listener was made in another", async () => {
      const where = inWindowLibrary(async () => entered());

      const reached = await inOpenLibrary(async () => {
        /** The switch itself runs outside the Library that asked for it. */
        await outsideLibrary(switchLibrary);
        return where({ sender: { id: 1 } });
      });

      expect(reached).toBe(next);
    });
  },
);
