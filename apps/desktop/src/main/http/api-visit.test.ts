import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "@pond/schema/json";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sandboxAppPaths } from "../app-paths";
import { executeBatch } from "../core/executor";
import { libraryHandle, readLibrary } from "../core/library-handle";
import type { LibraryHandle } from "../core/library-handle";
import { holderFile, holdLibrary, readHolder } from "../core/library-holder";
import { invalidatePrefs, setPrefs } from "../core/prefs";
import {
  recordRecentLibrary,
  removeRecentLibrary,
} from "../core/recent-libraries";
import { canUndo } from "../core/undo";
import { closeDb, getDb, setLibraryHost } from "../db";
import { readOrCreateLibraryId } from "../lib/library-id";
import { invalidatePaths, resolvePaths } from "../paths";
import { apiRuntime, visitLibrary } from "./api-runtime";
import type { ApiRuntime } from "./api-runtime";
import { savesRoutes } from "./saves";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function create(id: string): Transaction {
  return {
    kind: "create",
    model: "save",
    id,
    data: {
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "complete",
    },
  };
}

async function allow(edit: boolean, search = true) {
  await setPrefs({
    agent: {
      mcpAccess: {
        defaults: { search, export: false, remember: false, edit },
      },
    },
  });
  invalidatePrefs();
}

/** Gives one Library switches of its own, over the default. */
async function allowFor(libraryId: string, edit: boolean) {
  await setPrefs({
    agent: {
      mcpAccess: {
        libraries: {
          [libraryId]: { search: true, export: false, remember: false, edit },
        },
      },
    },
  });
  invalidatePrefs();
}

const Reply = z.object({
  status: z.string(),
  data: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
const Saves = z.array(z.object({ id: z.string(), tags: z.array(z.string()) }));

/** The app's own runtime, waiting a moment for a holder where the app waits ten seconds. */
const runtime: ApiRuntime = {
  ...apiRuntime,
  visit: (id, use, run) => visitLibrary(id, use, run, 50),
};

async function post(path: string, body: JsonObject, as = runtime) {
  const response = await savesRoutes(as).request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ...Reply.parse(await response.json()), http: response.status };
}

async function tagsOf(libraryId?: string) {
  const reply = await post("/get", libraryId ? { libraryId } : {});
  return Object.fromEntries(
    Saves.parse(reply.data).map((save) => [save.id, save.tags]),
  );
}

describe.skipIf(!nativeAvailable())(
  "the Local API in a Library that isn't open",
  () => {
    let root = "";
    let closed: LibraryHandle;
    let note: JsonObject;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), "pond-api-visit-"));
      vi.stubEnv("POND_SANDBOX", root);
      const appData = sandboxAppPaths(root).userData;

      invalidatePaths();
      const first = resolvePaths(join(root, "Closed.pond"), appData);
      await executeBatch([create("closed-save")]);
      closeDb();
      closed = libraryHandle(
        appData,
        first.libraryRoot,
        first.libraryId,
        "Closed",
      );

      invalidatePaths();
      resolvePaths(join(root, "Open.pond"), appData);
      setLibraryHost("app");
      await executeBatch([create("open-save")]);
      recordRecentLibrary(
        join(appData, "recent-libraries.json"),
        closed.paths.libraryRoot,
      );
      await allow(true);
      note = { libraryId: closed.id, id: "closed-save", note: "held" };
    });
    afterAll(() => {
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

    it("tags a Save there, and leaves the open Library and its Undo alone", async () => {
      const reply = await post("/tags", {
        libraryId: closed.id,
        ids: ["closed-save"],
        add: ["from-api"],
      });
      expect(reply).toMatchObject({ status: "success", data: { changed: 1 } });
      expect(await tagsOf(closed.id)).toEqual({ "closed-save": ["from-api"] });
      expect(await tagsOf()).toEqual({ "open-save": [] });
      expect(canUndo()).toBe(false);
      expect(readHolder(holderFile(closed.paths))).toBeNull();
      /** The open Library is still the one this process answers for. */
      expect(resolvePaths().libraryId).not.toBe(closed.id);
      await getDb();
    });

    it("moves a Save to the Trash there and rates it", async () => {
      expect(
        await post("/rating", {
          libraryId: closed.id,
          ids: ["closed-save"],
          rating: 4,
        }),
      ).toMatchObject({ data: { changed: 1 } });
      expect(
        await post("/trash", { libraryId: closed.id, ids: ["closed-save"] }),
      ).toMatchObject({ data: { changed: 1 } });
      expect(await tagsOf(closed.id)).toEqual({});
      expect(
        await post("/restore", { libraryId: closed.id, ids: ["closed-save"] }),
      ).toMatchObject({ data: { changed: 1 } });
      const rated = await readLibrary(closed, (db) =>
        db.$raw
          .prepare("SELECT rating FROM saves WHERE id = 'closed-save'")
          .get(),
      );
      expect(rated).toEqual({ ok: true, value: { rating: 4 } });
    });

    it("says the Save isn't there when the id belongs to the open Library", async () => {
      expect(
        await post("/tags", {
          libraryId: closed.id,
          ids: ["open-save"],
          add: ["wrong"],
        }),
      ).toMatchObject({ http: 404, error: { code: "save_not_found" } });
    });

    it("asks for a retry while an agent is editing the Library", async () => {
      const hold = await holdLibrary(holderFile(closed.paths), "agent");
      if (!hold.held) throw new Error("The Library was already held.");
      try {
        expect(await post("/note", note)).toMatchObject({
          http: 409,
          error: {
            code: "library_busy",
            message: expect.stringContaining("again in a moment"),
          },
        });
        /** A read takes its own copy of the index, so it doesn't wait. */
        expect(await tagsOf(closed.id)).toHaveProperty("closed-save");
      } finally {
        hold.release();
      }
    });

    it("says at once that a retry won't help while a server keeps the Library", async () => {
      const hold = await holdLibrary(holderFile(closed.paths), "server");
      if (!hold.held) throw new Error("The Library was already held.");
      try {
        /** The app's own ten-second wait: a refusal that waited would time this test out. */
        expect(await post("/note", note, apiRuntime)).toMatchObject({
          http: 409,
          error: {
            code: "library_held",
            message: expect.stringContaining("won't help"),
          },
        });
      } finally {
        hold.release();
      }
    });

    it("checks the switch again once it holds the Library", async () => {
      const hold = await holdLibrary(holderFile(closed.paths), "agent");
      if (!hold.held) throw new Error("The Library was already held.");
      /** Allowed when asked, and waiting for the agent to finish. */
      const waiting = post("/note", note, apiRuntime);
      await allow(false);
      hold.release();
      try {
        expect(await waiting).toMatchObject({
          http: 403,
          error: { message: expect.stringContaining("Model Context Protocol") },
        });
      } finally {
        await allow(true);
      }
    });

    it("puts the Library back when the app opens it during the edit", async () => {
      /** The app takes the Library after the edit began and before it commits. */
      const taken: ApiRuntime = {
        ...runtime,
        async bulkEdit(input) {
          const app = await holdLibrary(holderFile(closed.paths), "app", {
            force: true,
          });
          try {
            return await apiRuntime.bulkEdit(input);
          } finally {
            if (app.held) app.release();
          }
        },
      };
      expect(
        await post(
          "/tags",
          { libraryId: closed.id, ids: ["closed-save"], add: ["mid-edit"] },
          taken,
        ),
      ).toMatchObject({
        http: 409,
        error: {
          code: "library_busy",
          message: expect.stringContaining("put it back"),
        },
      });
      expect((await tagsOf(closed.id))["closed-save"]).not.toContain(
        "mid-edit",
      );
    });

    it("names no Library when two folders share the id", async () => {
      const copy = join(root, "Copy.pond");
      const recent = join(resolvePaths().appData, "recent-libraries.json");
      cpSync(closed.paths.libraryRoot, copy, { recursive: true });
      recordRecentLibrary(recent, copy);
      try {
        expect(await post("/get", { libraryId: closed.id })).toMatchObject({
          http: 404,
          error: {
            code: "library_not_found",
            message: expect.stringContaining("More than one"),
          },
        });
      } finally {
        removeRecentLibrary(recent, copy);
      }
      expect(await tagsOf(closed.id)).toHaveProperty("closed-save");
    });

    it("tells a Library Pond never opened here from one whose folder is gone", async () => {
      const fresh = join(root, "Fresh.pond");
      mkdirSync(fresh);
      const libraryId = readOrCreateLibraryId(fresh);
      const recent = join(resolvePaths().appData, "recent-libraries.json");
      recordRecentLibrary(recent, fresh);
      try {
        expect(await post("/get", { libraryId })).toMatchObject({
          http: 409,
          error: {
            code: "library_unavailable",
            message: expect.stringContaining("Open this Library in Pond once"),
          },
        });
        /** Its folder goes away; Pond still knows the id it had. */
        rmSync(join(fresh, "metadata.json"));
        expect(await post("/get", { libraryId })).toMatchObject({
          http: 409,
          error: {
            code: "library_unavailable",
            message: "This Library isn't on this computer.",
          },
        });
      } finally {
        removeRecentLibrary(recent, fresh);
      }
    });

    it("refuses an edit when Edit Library is off, and still reads", async () => {
      await allow(false);
      try {
        expect(
          await post("/favorite", {
            libraryId: closed.id,
            ids: ["closed-save"],
            favorite: true,
          }),
        ).toMatchObject({ http: 403, error: { code: "forbidden" } });
        expect(await tagsOf(closed.id)).toHaveProperty("closed-save");
        await allow(false, false);
        expect(await post("/get", { libraryId: closed.id })).toMatchObject({
          http: 403,
        });
      } finally {
        await allow(true);
      }
    });

    it("refuses a Library it doesn't know", async () => {
      expect(
        await post("/get", { libraryId: "no-such-library" }),
      ).toMatchObject({
        http: 404,
        error: {
          code: "library_not_found",
          message: expect.stringContaining("pond libraries list"),
        },
      });
    });

    it("serves only its own Library as a server", async () => {
      setLibraryHost("server");
      try {
        expect(await post("/get", { libraryId: closed.id })).toMatchObject({
          http: 409,
          error: { code: "library_mismatch" },
        });
      } finally {
        setLibraryHost("app");
      }
    });

    it("follows the Library's own switches over the default", async () => {
      await allowFor(closed.id, false);
      invalidatePrefs();
      try {
        expect(await post("/note", note)).toMatchObject({ http: 403 });
        await allow(false);
        await allowFor(closed.id, true);
        invalidatePrefs();
        expect(await post("/note", note)).toMatchObject({
          data: { changed: 1 },
        });
      } finally {
        await allow(true);
      }
    });
  },
);
