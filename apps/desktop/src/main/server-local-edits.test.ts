import { statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApiOperationRequest } from "@pond/schema/api";
import type { CaptureReceipt, CaptureWebDraft } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { previewOnServer, runOnServer } from "./core/agent/mcp/app-client";
import type { PondOperation } from "./core/agent/operations";
import { PondError } from "./lib/pond-error";
import { requestNative } from "./native/client";
import { nativeSocketPath } from "./native/paths";
import type { OperationPorts } from "./native/rpc";
import { startNativeServer, stopNativeServer } from "./native/server";
import {
  localEditCatalog,
  localEditRefusal,
  serverNativeDispatch,
  serverOperationPorts,
} from "./server-local-edits";
import type { ServerNativePorts } from "./server-local-edits";
import { SERVER_OPERATIONS } from "./server-operations";

const bulk = (operation: JsonObject): ApiOperationRequest => ({
  operation: "saves.bulkEdit",
  arguments: { ids: ["a"], operation },
});

function operation(name: string): PondOperation {
  return {
    name,
    description: name,
    access: "review",
    inputSchema: z.object({}),
    execute: async () => null,
  };
}

function receipt(id: string): CaptureReceipt {
  return {
    id,
    library: "lib",
    state: "accepted",
    completed: 0,
    total: 1,
    saveIds: [],
    duplicateCount: 0,
  };
}

function inner(calls: Array<string> = []): OperationPorts {
  return {
    saveFile: async () => {
      calls.push("saveFile");
      return null;
    },
    list: async () => {
      calls.push("list");
      return [];
    },
    preview: async (request) => {
      calls.push(`preview ${request.operation}`);
      return { token: "t", libraryId: "lib" };
    },
    run: async (request) => {
      calls.push(`run ${request.operation}`);
      return { changed: 1 };
    },
  };
}

function ports(overrides: Partial<ServerNativePorts> = {}): ServerNativePorts {
  return {
    appVersion: () => "1.2.3",
    libraryInfo: async () => {
      throw new Error("unused");
    },
    enqueue: async () => ({ id: "save", created: true }),
    ...overrides,
  };
}

describe("localEditRefusal", () => {
  it("offers every operation a server answers over its API", () => {
    for (const operation of SERVER_OPERATIONS) {
      expect(localEditRefusal({ operation, arguments: {} })).toBeNull();
    }
  });

  it("offers the Save edits a server makes for a connected app", () => {
    const offered: Array<JsonObject> = [
      { kind: "tags", tags: ["a"] },
      { kind: "tags", tags: ["a"], mode: "add" },
      { kind: "tags", tags: ["a"], mode: "remove" },
      { kind: "rating", rating: 3 },
      { kind: "favorite", favorite: true },
      { kind: "notes", notes: "n" },
      { kind: "trash" },
      { kind: "untrash" },
    ];
    for (const operation of offered) {
      expect(
        localEditRefusal(bulk(operation)),
        String(operation.kind),
      ).toBeNull();
    }
    expect(
      localEditRefusal({
        operation: "folders.addSaves",
        arguments: { folderId: "f", saveIds: ["a"] },
      }),
    ).toBeNull();
  });

  it("names what a server has no route for", () => {
    expect(
      localEditRefusal(bulk({ kind: "tags", tags: [], mode: "replace" })),
    ).toBe("replacing tags");
    expect(localEditRefusal(bulk({ kind: "snooze", until: 1 }))).toBe(
      "the snooze edit",
    );
    expect(localEditRefusal(bulk({ kind: "inbox", state: null }))).toBe(
      "the inbox edit",
    );
    expect(localEditRefusal(bulk({ kind: "suggested-tags" }))).toBe(
      "the suggested-tags edit",
    );
    for (const operation of [
      "saves.addLinks",
      "saves.setDerived",
      "saves.queryPage",
      "folders.createWithSaves",
    ]) {
      expect(localEditRefusal({ operation, arguments: {} })).toBe(operation);
    }
  });
});

describe("serverOperationPorts", () => {
  it("runs what the server offers through the same checks the app gives an agent", async () => {
    const calls: Array<string> = [];
    const server = serverOperationPorts(inner(calls), 7);
    const request = bulk({ kind: "rating", rating: 2 });
    await server.preview(request);
    await server.run({ ...request, token: "t" });
    await server.list();
    expect(calls).toEqual([
      "preview saves.bulkEdit",
      "run saves.bulkEdit",
      "list",
    ]);
  });

  it("refuses the rest before anything runs, naming the server", async () => {
    const calls: Array<string> = [];
    const server = serverOperationPorts(inner(calls), 7);
    const refused = [
      server.preview({ operation: "saves.addLinks", arguments: {} }),
      server.run({ operation: "saves.addLinks", arguments: {}, token: "t" }),
      server.run({ ...bulk({ kind: "snooze", until: 1 }), token: "t" }),
      server.saveFile("lib", "/tmp/a.png"),
    ];
    for (const attempt of refused) {
      const error = await attempt.then(
        () => null,
        (cause: unknown) => cause,
      );
      expect(error).toBeInstanceOf(PondError);
      expect(error).toMatchObject({
        code: "library_held",
        message: expect.stringContaining("A Pond server (process 7)"),
      });
    }
    expect(calls).toEqual([]);
  });
});

describe("localEditCatalog", () => {
  it("adds only the mapped Save edits to the server's own operations", () => {
    const catalog = localEditCatalog(
      [operation("tags.rename")],
      [
        operation("saves.bulkEdit"),
        operation("saves.purge"),
        operation("folders.addSaves"),
        operation("folders.assign"),
      ],
      () => "lib",
    );
    expect(catalog.operations.map((entry) => entry.name)).toEqual([
      "tags.rename",
      "saves.bulkEdit",
      "folders.addSaves",
    ]);
    expect(catalog.libraryId()).toBe("lib");
  });
});

describe("a Pond server's local socket", () => {
  let dir = "";
  let server: Awaited<ReturnType<typeof startNativeServer>> | null = null;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pond-srv-"));
    vi.stubEnv("POND_SANDBOX", dir);
  });
  afterEach(async () => {
    await stopNativeServer(server);
    server = null;
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  async function listen(overrides: Partial<ServerNativePorts> = {}) {
    const path = await nativeSocketPath();
    server = await startNativeServer({
      path,
      dispatch: serverNativeDispatch(ports(overrides)),
    });
    return path;
  }

  it("takes a save from the browser extension, queued or live, into the capture queue", async () => {
    const taken: Array<CaptureWebDraft> = [];
    const path = await listen({
      capture: async (draft) => {
        taken.push(draft);
        return receipt(draft.id);
      },
    });
    const draft = {
      id: "from-extension",
      metadata: { tags: [], folderIds: [] },
      items: [{ kind: "url" as const, url: "https://example.com/a" }],
    };
    for (const type of ["capture.queue", "capture.accept"] as const) {
      expect(await requestNative(path, { type, draft }, 2000)).toEqual({
        ok: true,
        data: receipt("from-extension"),
      });
    }
    expect(taken.map((item) => item.id)).toEqual([
      "from-extension",
      "from-extension",
    ]);
  });

  it("answers hello, and leaves sign-ins, windows and memory to the app", async () => {
    const path = await listen();
    expect(await requestNative(path, { type: "hello" }, 2000)).toEqual({
      ok: true,
      data: { app: "pond", version: "1.2.3" },
    });
    expect(
      await requestNative(
        path,
        { type: "session.import", source: "reddit", cookies: [] },
        2000,
      ),
    ).toEqual({ ok: false, error: "session_import_unavailable" });
    expect(
      await requestNative(
        path,
        { type: "app.navigate", target: { kind: "save", id: "a" } },
        2000,
      ),
    ).toEqual({ ok: false, error: "navigate_unavailable" });
    expect(
      await requestNative(path, { type: "session.pending" }, 2000),
    ).toEqual({ ok: true, data: null });
  });

  it.skipIf(process.platform === "win32")(
    "lets only its owner connect",
    async () => {
      const path = await listen();
      expect(statSync(path).mode & 0o777).toBe(0o600);
    },
  );

  it("runs a forwarded edit and returns the server's answer", async () => {
    await listen({ operations: serverOperationPorts(inner(), 7) });
    const request = bulk({ kind: "favorite", favorite: true });
    expect(await previewOnServer("lib", request)).toEqual({
      ok: true,
      data: { token: "t", libraryId: "lib" },
    });
    expect(await runOnServer({ ...request, token: "t" })).toEqual({
      ok: true,
      data: { changed: 1 },
    });
  });

  it("doesn't run a preview made for another Library", async () => {
    await listen({ operations: serverOperationPorts(inner(), 7) });
    expect(
      await previewOnServer("another", bulk({ kind: "trash" })),
    ).toBeNull();
  });

  it("returns the server's refusal for a forwarded operation it doesn't offer", async () => {
    await listen({ operations: serverOperationPorts(inner(), 7) });
    const refusal = {
      reason: "library_held",
      error: expect.stringContaining(
        "A Pond server (process 7) has this Library open and doesn't offer saves.addLinks.",
      ),
    };
    const request = { operation: "saves.addLinks", arguments: {} };
    expect(await previewOnServer("lib", request)).toEqual(refusal);
    expect(await runOnServer({ ...request, token: "t" })).toEqual(refusal);
  });

  it("says the outcome is unknown when the server goes away mid-request", async () => {
    const started = Promise.withResolvers<void>();
    await listen({
      operations: serverOperationPorts(
        {
          ...inner(),
          run: () => {
            started.resolve();
            return new Promise(() => {});
          },
          preview: () => {
            started.resolve();
            return new Promise(() => {});
          },
        },
        7,
      ),
    });
    const request = bulk({ kind: "trash" });
    const run = runOnServer({ ...request, token: "t" });
    await started.promise;
    await stopNativeServer(server);
    server = null;
    expect(await run).toMatchObject({
      reason: "unknown_outcome",
      error: expect.stringContaining("stopped answering"),
    });
  });

  it("answers null when no server listens, so the caller can say the Library is held", async () => {
    expect(
      await runOnServer({ ...bulk({ kind: "trash" }), token: "t" }),
    ).toBeNull();
    expect(await previewOnServer("lib", bulk({ kind: "trash" }))).toBeNull();
  });
});
