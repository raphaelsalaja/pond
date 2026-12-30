import { request as httpRequest } from "node:http";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import type { ApiRuntime } from "./api-runtime";
import type { EnqueueDependencies } from "./enqueue";
import { createRemoteGuard } from "./remote-guard";
import { buildApiApp, listenApi } from "./server";
import type { RunningServer } from "./server";

const SERVER_TOKEN = "server-token-0123456789abcdef0123456789";
const INGEST_TOKEN = "ingest-token-0123456789abcdef0123456789";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const SaveListSchema = z.object({
  data: z.array(z.object({ id: z.string(), url: z.string() })),
});
const SaveSchema = z.object({
  data: z.object({ id: z.string(), libraryId: z.string(), url: z.string() }),
});
const CreatedSchema = z.object({
  data: z.object({ id: z.string(), created: z.boolean(), status: z.string() }),
});
const ErrorSchema = z.object({ error: z.object({ code: z.string() }) });

interface Reply {
  status: number;
  body: string;
  headers: Record<string, string | Array<string> | undefined>;
}

/** Plain `node:http`, since `fetch` won't send a chosen `Host` header. */
function call(
  server: RunningServer,
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: object;
  } = {},
): Promise<Reply> {
  const body = options.body ? JSON.stringify(options.body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: server.port,
        path,
        method: options.method ?? "GET",
        headers: {
          ...(options.token && { authorization: `Bearer ${options.token}` }),
          ...(body && { "content-type": "application/json" }),
          ...options.headers,
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: text,
            headers: res.headers,
          }),
        );
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

function library() {
  const sqlite = new Database(":memory:");
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  const runtime: ApiRuntime = {
    getDb: async () => db,
    libraryId: () => "lib-server",
    bulkEdit: async (input) => ({ changed: input.ids.length }),
    assignFolders: async () => {},
    renameSave: async () => ({ changed: 1 }),
  };
  const enqueued: Array<string> = [];
  /** Stands in for the ingest pipeline: it writes the Save row the way enqueue does. */
  const enqueue: EnqueueDependencies = {
    getDb: async () => db,
    async enqueue(url) {
      const id = `save-${enqueued.length + 1}`;
      enqueued.push(url);
      sqlite
        .prepare(
          "INSERT INTO saves (id, source, source_id, url, status, saved_at, tags) VALUES (?, 'web', ?, ?, 'ingesting', ?, '[]')",
        )
        .run(id, id, url, 1_700_000_000_000 + enqueued.length);
      return { id, created: true };
    },
    setSaveTags: async () => {},
    addSavesToFolder: async () => {},
  };
  return { sqlite, runtime, enqueue, enqueued };
}

describe.skipIf(!nativeSqliteAvailable())("headless server", () => {
  let lib: ReturnType<typeof library>;
  let server: RunningServer;

  beforeEach(async () => {
    lib = library();
    const hono = buildApiApp({
      version: "0.0.0",
      guard: createRemoteGuard({
        allowedHosts: ["pond.example.com"],
        allowedOrigins: ["https://app.example.com"],
      }),
      token: async () => SERVER_TOKEN,
      scopedToken: async () => null,
      libraryLocations: false,
      mcpSnippet: false,
      runtime: lib.runtime,
      enqueue: lib.enqueue,
    });
    server = await listenApi(hono, "127.0.0.1", 0);
  });

  afterEach(async () => {
    await server.close();
    lib.sqlite.close();
  });

  it("creates a Save, then lists and reads it", async () => {
    const created = await call(server, "/api/v2/enqueue", {
      method: "POST",
      token: SERVER_TOKEN,
      body: { url: "https://example.com/article" },
    });
    expect(created.status).toBe(200);
    const { data: save } = CreatedSchema.parse(JSON.parse(created.body));
    expect(save).toEqual({ id: "save-1", created: true, status: "ingesting" });
    expect(lib.enqueued).toEqual(["https://example.com/article"]);

    const listed = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
    });
    expect(listed.status).toBe(200);
    expect(SaveListSchema.parse(JSON.parse(listed.body)).data).toEqual([
      expect.objectContaining({
        id: "save-1",
        url: "https://example.com/article",
      }),
    ]);

    const read = await call(
      server,
      "/api/v2/saves/info?id=save-1&libraryId=lib-server",
      { token: SERVER_TOKEN },
    );
    expect(read.status).toBe(200);
    expect(SaveSchema.parse(JSON.parse(read.body)).data).toEqual(
      expect.objectContaining({
        id: "save-1",
        libraryId: "lib-server",
        url: "https://example.com/article",
      }),
    );
  });

  it("refuses requests without the server token", async () => {
    for (const token of [undefined, INGEST_TOKEN]) {
      const reply = await call(server, "/api/v2/saves/get", { token });
      expect(reply.status).toBe(401);
      expect(ErrorSchema.parse(JSON.parse(reply.body)).error.code).toBe(
        "unauthorized",
      );
    }
  });

  it("answers only the host names it was started with", async () => {
    const rebound = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
      headers: { host: "attacker.example" },
    });
    expect(rebound.status).toBe(403);

    const named = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
      headers: { host: "pond.example.com:41620" },
    });
    expect(named.status).toBe(200);
  });

  it("refuses browser origins it wasn't told about", async () => {
    const page = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
      headers: { origin: "https://evil.example" },
    });
    expect(page.status).toBe(403);
    const extension = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
      headers: { origin: "chrome-extension://abcdefghijklmnop" },
    });
    expect(extension.status).toBe(403);

    const allowed = await call(server, "/api/v2/saves/get", {
      token: SERVER_TOKEN,
      headers: { origin: "https://app.example.com" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      "https://app.example.com",
    );
  });

  it("keeps to the Library it was started with", async () => {
    const reply = await call(server, "/api/v2/library/switch", {
      method: "POST",
      token: SERVER_TOKEN,
      body: { path: "/tmp/other.pond" },
    });
    expect(reply.status).toBe(404);
  });
});
