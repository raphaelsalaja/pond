import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SaveFile } from "@pond/schema/db";
import type { JsonObject } from "@pond/schema/json";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sandboxAppPaths } from "../app-paths";
import { registerPondOperations } from "../core/agent/operations";
import { executeBatch } from "../core/executor";
import { libraryHandle, readLibrary } from "../core/library-handle";
import type { LibraryHandle } from "../core/library-handle";
import { holderFile, holdLibrary, readHolder } from "../core/library-holder";
import { inOpenLibrary } from "../core/open-library";
import { invalidatePrefs, setPrefs } from "../core/prefs";
import { currentLibraryId } from "../core/prefs-scope";
import {
  recordRecentLibrary,
  removeRecentLibrary,
} from "../core/recent-libraries";
import { canUndo } from "../core/undo";
import { closeLibraryBeside, openLibraryBeside } from "../database/lifecycle";
import { closeDb, openLibrary, setLibraryHost } from "../db";
import { agentOperationsForQueries } from "../ipc/queries/agent-operations";
import { bulkQueries } from "../ipc/queries/bulk";
import { settingsQueries } from "../ipc/queries/settings";
import { readOrCreateLibraryId } from "../lib/library-id";
import { invalidatePaths, resolvePaths, saveDirIn } from "../paths";
import { apiRuntime, visitLibrary } from "./api-runtime";
import type { ApiRuntime } from "./api-runtime";
import { libraryRoutes } from "./library";
import { operationRoutes } from "./operations";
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

function create(id: string, files: Array<SaveFile> = []): Transaction {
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
      files,
    },
  };
}

/** A one-pixel PNG, the file the closed Library's Save holds. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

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

async function post(
  path: string,
  body: JsonObject,
  as = runtime,
  routes = savesRoutes,
) {
  const response = await routes(as).request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ...Reply.parse(await response.json()), http: response.status };
}

async function get(path: string, routes = savesRoutes) {
  const response = await routes(runtime).request(path);
  return { ...Reply.parse(await response.json()), http: response.status };
}

/** A route that answers with a file's bytes. */
async function bytes(path: string) {
  const response = await savesRoutes(runtime).request(path);
  return {
    http: response.status,
    type: response.headers.get("content-type"),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

const EVERYTHING: JsonObject = {
  query: { combinator: "and", rules: [] },
  limit: 10,
  sortKey: "savedAt",
  sortDir: "desc",
};

const Preview = z.object({ token: z.string(), libraryId: z.string() });

/** Previews an operation, then runs it with the token, as the CLI does. */
async function operate(
  operation: string,
  args: JsonObject,
  libraryId?: string,
  runIn = libraryId,
) {
  const request = { operation, arguments: args };
  const preview = await post(
    "/preview",
    libraryId ? { ...request, libraryId } : request,
    runtime,
    operationRoutes,
  );
  if (preview.status !== "success") return preview;
  const { token } = Preview.parse(preview.data);
  return post(
    "/run",
    runIn ? { ...request, token, libraryId: runIn } : { ...request, token },
    runtime,
    operationRoutes,
  );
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
      mkdirSync(saveDirIn(first.libraryRoot, "closed-save"), {
        recursive: true,
      });
      writeFileSync(
        join(saveDirIn(first.libraryRoot, "closed-save"), "photo.png"),
        PHOTO,
      );
      await executeBatch([
        create("closed-save", [
          {
            kind: "image",
            path: "photo.png",
            sha256: "",
            size: PHOTO.length,
            mimeType: "image/png",
          },
        ]),
      ]);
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
      await inOpenLibrary(() => executeBatch([create("open-save")]));
      recordRecentLibrary(
        join(appData, "recent-libraries.json"),
        closed.paths.libraryRoot,
      );
      await allow(true);
      note = { libraryId: closed.id, id: "closed-save", note: "held" };
      registerPondOperations({
        operations: agentOperationsForQueries({
          ...bulkQueries,
          ...settingsQueries,
        }),
        libraryId: currentLibraryId,
      });
    });
    afterAll(() => {
      registerPondOperations({ operations: [], libraryId: () => "" });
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
      await openLibrary();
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

    it("refuses at preview what would be refused at run", async () => {
      const edit = {
        operation: "saves.bulkEdit",
        arguments: {
          ids: ["closed-save"],
          operation: { kind: "rating", rating: 2 },
        },
      };
      expect(
        await post(
          "/preview",
          { ...edit, libraryId: "no-such-library" },
          runtime,
          operationRoutes,
        ),
      ).toMatchObject({ http: 404, error: { code: "library_not_found" } });
      await allow(false);
      try {
        expect(
          await post(
            "/preview",
            { ...edit, libraryId: closed.id },
            runtime,
            operationRoutes,
          ),
        ).toMatchObject({
          http: 403,
          error: { message: expect.stringContaining("Edit Library is off") },
        });
      } finally {
        await allow(true);
      }
    });

    it("runs an operation there with a preview bound to that Library", async () => {
      const edit = {
        ids: ["closed-save"],
        operation: { kind: "tags", tags: ["by-cli"], mode: "add" },
      };
      expect(await operate("saves.bulkEdit", edit, closed.id)).toMatchObject({
        status: "success",
        data: { changed: 1 },
      });
      expect((await tagsOf(closed.id))["closed-save"]).toContain("by-cli");
      expect(await tagsOf()).toEqual({ "open-save": [] });
      /** A token previewed for one Library doesn't run in the other. */
      expect(
        await operate(
          "saves.bulkEdit",
          edit,
          closed.id,
          resolvePaths().libraryId,
        ),
      ).toMatchObject({ http: 409, error: { code: "stale_preview" } });
      expect(
        await operate("saves.bulkEdit", edit, undefined, closed.id),
      ).toMatchObject({ http: 409, error: { code: "stale_preview" } });
    });

    it("keeps an operation that isn't about Saves, Folders or tags to the open Library", async () => {
      expect(await operate("settings.getPrefs", {}, closed.id)).toMatchObject({
        http: 409,
        error: { code: "library_mismatch" },
      });
      expect(await operate("settings.getPrefs", {})).toMatchObject({
        status: "success",
      });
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

    it("reads a Save, its text, its file and its thumbnail there", async () => {
      const named = `libraryId=${closed.id}`;
      expect(await get(`/info?id=closed-save&${named}`)).toMatchObject({
        data: { id: "closed-save", libraryId: closed.id },
      });
      expect(await get(`/text?id=closed-save&${named}`)).toMatchObject({
        data: { id: "closed-save" },
      });
      /** The same id without the Library is looked up in the open one. */
      expect(await get("/info?id=closed-save")).toMatchObject({
        http: 404,
        error: { code: "save_not_found" },
      });
      const file = await bytes(`/file?id=closed-save&${named}`);
      expect(file).toMatchObject({ http: 200, type: "image/png" });
      expect(file.bytes.equals(PHOTO)).toBe(true);
      const thumb = await bytes(`/thumb?id=closed-save&${named}`);
      expect(thumb).toMatchObject({ http: 200, type: "image/png" });
      expect(thumb.bytes.equals(PHOTO)).toBe(true);
      expect(await get(`/file?id=closed-save&index=1&${named}`)).toMatchObject({
        http: 422,
      });
      expect(await get(`/status?ids=closed-save&${named}`)).toMatchObject({
        data: [{ id: "closed-save" }],
      });
      /** The open Library has no such Save to report on. */
      expect(await get("/status?ids=closed-save")).toMatchObject({ data: [] });
    });

    it("answers every Library route for the Library asked, or refuses", async () => {
      const named = `libraryId=${closed.id}`;
      expect(await get(`/info?${named}`, libraryRoutes)).toMatchObject({
        data: {
          libraryId: closed.id,
          path: closed.paths.libraryRoot,
          counts: { active: 1 },
        },
      });
      expect(await get("/info", libraryRoutes)).toMatchObject({
        data: { libraryId: currentLibraryId() },
      });
      expect(await get(`/views?${named}`, libraryRoutes)).toMatchObject({
        data: [],
      });
      expect(await get(`/tags?${named}`, libraryRoutes)).toMatchObject({
        status: "success",
      });
      expect(await get(`/sources?${named}`, libraryRoutes)).toMatchObject({
        data: [{ source: "local", count: 1 }],
      });
      expect(await get(`/folders?${named}`, libraryRoutes)).toMatchObject({
        data: [],
      });
      /** A query names the Library in its address or in its body, and both mean the same. */
      for (const [path, body] of [
        [`/query?${named}`, EVERYTHING],
        ["/query", { ...EVERYTHING, libraryId: closed.id }],
        [`/query?${named}`, { ...EVERYTHING, libraryId: closed.id }],
      ] as const) {
        expect(await post(path, body, runtime, libraryRoutes)).toMatchObject({
          data: { ids: ["closed-save"], libraryId: closed.id },
        });
      }
      expect(
        await post(
          `/query?${named}`,
          { ...EVERYTHING, libraryId: currentLibraryId() },
          runtime,
          libraryRoutes,
        ),
      ).toMatchObject({ http: 422, error: { code: "invalid_request" } });

      /** Search, related Saves and conversion work on the open Library alone. */
      const openOnly = { http: 409, error: { code: "library_mismatch" } };
      expect(
        await post(
          "/search",
          { query: "pond", libraryId: closed.id },
          runtime,
          libraryRoutes,
        ),
      ).toMatchObject(openOnly);
      expect(
        await post(
          `/search?${named}`,
          { query: "pond" },
          runtime,
          libraryRoutes,
        ),
      ).toMatchObject(openOnly);
      expect(await get(`/related?id=closed-save&${named}`)).toMatchObject(
        openOnly,
      );
      expect(
        await get(`/conversion/presets?${named}`, libraryRoutes),
      ).toMatchObject(openOnly);

      expect(
        await get("/sources?libraryId=no-such-library", libraryRoutes),
      ).toMatchObject({ http: 404, error: { code: "library_not_found" } });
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

    it("serves only its own Library as a server, on every route", async () => {
      const named = `libraryId=${closed.id}`;
      const refusal = {
        http: 409,
        error: {
          code: "library_mismatch",
          message:
            "This Pond serves one Library, and the request names another.",
        },
      };
      setLibraryHost("server");
      try {
        expect(await post("/get", { libraryId: closed.id })).toMatchObject(
          refusal,
        );
        expect(await post("/note", note)).toMatchObject(refusal);
        for (const path of [
          `/info?id=closed-save&${named}`,
          `/text?id=closed-save&${named}`,
          `/file?id=closed-save&${named}`,
          `/thumb?id=closed-save&${named}`,
          `/status?ids=closed-save&${named}`,
        ]) {
          expect(await get(path)).toMatchObject(refusal);
        }
        for (const path of [
          "/info",
          "/views",
          "/tags",
          "/folders",
          "/sources",
        ]) {
          expect(await get(`${path}?${named}`, libraryRoutes)).toMatchObject(
            refusal,
          );
        }
        expect(
          await post(`/query?${named}`, EVERYTHING, runtime, libraryRoutes),
        ).toMatchObject(refusal);
        /** Its own Library is still served. */
        expect(await get("/info", libraryRoutes)).toMatchObject({
          data: { libraryId: currentLibraryId() },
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

    it("edits a Library a second window has open, where a visit would find it held", async () => {
      const beside = await openLibraryBeside(closed.paths);
      if (!beside) throw new Error("The Library did not open beside.");
      try {
        const reply = await post(
          "/note",
          { ...note, note: "while a window has it" },
          apiRuntime,
        );
        expect(reply).toMatchObject({ http: 200, status: "success" });
        /** The window still holds it: the request ran in the window's Library and let go of nothing. */
        expect(readHolder(holderFile(closed.paths))).toMatchObject({
          pid: process.pid,
          host: "app",
        });
        expect(beside.lost()).toBe(false);
        expect(resolvePaths().libraryId).not.toBe(closed.id);
      } finally {
        await closeLibraryBeside(closed.id);
      }
    });

    it("says only what it knows when the Library's files are newer than its index", async () => {
      const { savesDir } = closed.paths;
      const { atime, mtime } = statSync(savesDir);
      const later = new Date(Date.now() + 60_000);
      /** A server on this computer with its own data folder leaves the same trace as another computer. */
      utimesSync(savesDir, later, later);
      try {
        const refusal = {
          http: 409,
          error: {
            code: "library_unavailable",
            message:
              "This Library changed since Pond last opened it on this computer. Open it in Pond on this computer, then run the request again.",
          },
        };
        expect(await post("/note", note)).toMatchObject(refusal);
        expect(await post("/get", { libraryId: closed.id })).toMatchObject(
          refusal,
        );
      } finally {
        utimesSync(savesDir, atime, mtime);
      }
    });
  },
);
