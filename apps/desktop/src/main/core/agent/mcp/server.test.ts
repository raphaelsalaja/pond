import { createHash } from "node:crypto";
import {
  existsSync,
  utimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryTransport,
  isJSONRPCResultResponse,
} from "@modelcontextprotocol/server";
import type {
  JSONRPCRequest,
  JSONRPCResultResponse,
} from "@modelcontextprotocol/server";
import type { JsonObject } from "@pond/schema/json";
import Database from "better-sqlite3";
import { app } from "electron";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { LibraryAccess } from "../../../../shared/mcp-access";
import { closeDb, getGlobalDb, initializePondSchema } from "../../../db";
import { writeBundleJson } from "../../../lib/library-config";
import { writeLibraryPointer } from "../../../lib/library-pointer";
import { startNativeServer, stopNativeServer } from "../../../native/server";
import { libraryId } from "../../../paths";
import { invalidatePaths } from "../../../paths";
import { getPrefs, invalidatePrefs, setPrefs } from "../../prefs";
import {
  recordRecentLibrary,
  removeRecentLibrary,
} from "../../recent-libraries";
import { intakeOperations } from "../intake";
import { pondOperationCatalog, registerPondOperations } from "../operations";
import { MCP_APP_MIME_TYPE, SAVES_VIEW_URI } from "./saves-view";
import { createPondServer, loadPondSkills } from "./server";

// Earlier server calls can open the global preferences database, which
// stays connected across Library switches. Isolate it before the first call.
beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), "pond-mcp-libraries-"));
  const appData = join(root, "app-data");
  const oldPath = app.getPath("userData");
  const oldHome = app.getPath("home");
  mkdirSync(join(appData, "indexes"), { recursive: true });
  app.setPath("userData", appData);
  app.setPath("home", root);
  invalidatePaths();
  invalidatePrefs();
  return async () => {
    if (existsSync(join(appData, "global.db")))
      (await getGlobalDb()).$raw.close();
    app.setPath("userData", oldPath);
    app.setPath("home", oldHome);
    rmSync(root, { recursive: true, force: true });
  };
});

const ToolsSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      title: z.string().optional(),
      annotations: z.record(z.string(), z.unknown()).optional(),
      inputSchema: z.json(),
      outputSchema: z.unknown().optional(),
      _meta: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

async function connect() {
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await createPondServer("0.0.0", await loadPondSkills()).connect(transport);
  const waiting = new Map<
    JSONRPCResultResponse["id"],
    (result: JSONRPCResultResponse["result"]) => void
  >();
  client.onmessage = (message) => {
    if (!isJSONRPCResultResponse(message)) return;
    waiting.get(message.id)?.(message.result);
  };
  await client.start();
  let next = 0;
  const call = (method: string, params: JSONRPCRequest["params"] = {}) => {
    next += 1;
    const id = next;
    return new Promise<JSONRPCResultResponse["result"]>((resolve) => {
      waiting.set(id, resolve);
      void client.send({ jsonrpc: "2.0", id, method, params });
    });
  };
  const init = await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "0.0.0" },
  });
  await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { call, init };
}

async function listTools() {
  const { call } = await connect();
  return ToolsSchema.parse(await call("tools/list")).tools;
}

describe("pond mcp server", () => {
  it("tells the model how to use Pond", async () => {
    const { init } = await connect();
    expect(init.instructions).toEqual(
      expect.stringContaining("library_overview"),
    );
  });

  it("keeps every tool name earlier releases published", async () => {
    const names = (await listTools()).map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "query_library",
        "search_library",
        "read_save",
        "grep_library",
        "list_folders",
        "open_save",
        "apply_filter",
        "list_conversion_capabilities",
        "list_conversion_presets",
        "save_conversion_preset",
        "start_conversion",
        "compress_images",
        "compress_videos",
        "conversion_status",
        "cancel_conversion",
        "recall",
        "reflect",
        "remember",
      ]),
    );
  });

  it("marks recall as read-only and remember as a write that changes nothing else", async () => {
    const tools = await listTools();
    const recall = tools.find((tool) => tool.name === "recall");
    expect(recall?.annotations?.readOnlyHint).toBe(true);
    expect(
      tools.find((tool) => tool.name === "reflect")?.annotations?.readOnlyHint,
    ).toBe(true);
    const remember = tools.find((tool) => tool.name === "remember");
    expect(remember?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
  });

  it("publishes the memory overview and memory template", async () => {
    const { call } = await connect();
    const resources = z
      .object({ resources: z.array(z.object({ uri: z.string() })) })
      .parse(await call("resources/list"));
    expect(resources.resources.map((entry) => entry.uri)).toContain(
      "pond://memory/overview",
    );
    const templates = z
      .object({
        resourceTemplates: z.array(z.object({ uriTemplate: z.string() })),
      })
      .parse(await call("resources/templates/list"));
    expect(
      templates.resourceTemplates.map((entry) => entry.uriTemplate),
    ).toContain("pond://memory/unit/{id}");
  });

  it("publishes non-recursive arguments for hosts that cannot resolve JSON references", async () => {
    const tools = await listTools();
    for (const name of ["run_operation", "run_read_operation"]) {
      const tool = tools.find((item) => item.name === name);
      expect(JSON.stringify(tool?.inputSchema)).not.toContain('"$ref"');
    }
  });

  it("marks only the compress tools and run_operation as destructive", async () => {
    const tools = await listTools();
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations?.openWorldHint, tool.name).toBe(
        tool.name === "run_operation" || tool.name === "save",
      );
    }
    const destructive = tools
      .filter((tool) => tool.annotations?.destructiveHint === true)
      .map((tool) => tool.name);
    expect(destructive).toEqual([
      "compress_images",
      "compress_videos",
      "run_operation",
    ]);
    const search = tools.find((tool) => tool.name === "search_library");
    expect(search?.annotations?.readOnlyHint).toBe(true);
  });

  it("links show_saves to the grid view", async () => {
    const tools = await listTools();
    const show = tools.find((tool) => tool.name === "show_saves");
    expect(show?._meta?.ui).toMatchObject({ resourceUri: SAVES_VIEW_URI });
    expect(show?.outputSchema).toBeDefined();
    const preview = tools.find((tool) => tool.name === "preview_save");
    expect(preview?._meta?.ui).toMatchObject({ visibility: ["app"] });
  });

  it("serves the grid as an MCP App page", async () => {
    const { call } = await connect();
    const result = z
      .object({
        contents: z.array(z.object({ mimeType: z.string(), text: z.string() })),
      })
      .parse(await call("resources/read", { uri: SAVES_VIEW_URI }));
    expect(result.contents[0]?.mimeType).toBe(MCP_APP_MIME_TYPE);
    expect(result.contents[0]?.text).toContain("ui/initialize");
  });

  it("lists Excerpts read-only and publishes the Excerpt template", async () => {
    const tools = await listTools();
    expect(
      tools.find((tool) => tool.name === "list_excerpts")?.annotations,
    ).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    const { call } = await connect();
    const result = z
      .object({
        resourceTemplates: z.array(z.object({ uriTemplate: z.string() })),
      })
      .parse(await call("resources/templates/list"));
    expect(
      result.resourceTemplates.map((entry) => entry.uriTemplate),
    ).toContain("pond://excerpt/{id}");
  });

  it("publishes Save and folder resource templates", async () => {
    const { call } = await connect();
    const result = z
      .object({
        resourceTemplates: z.array(z.object({ uriTemplate: z.string() })),
      })
      .parse(await call("resources/templates/list"));
    expect(result.resourceTemplates.map((entry) => entry.uriTemplate)).toEqual(
      expect.arrayContaining(["pond://save/{id}", "pond://folder/{id}"]),
    );
  });

  it("offers prompts that fill in the date range", async () => {
    const { call } = await connect();
    const prompts = z
      .object({ prompts: z.array(z.object({ name: z.string() })) })
      .parse(await call("prompts/list"));
    expect(prompts.prompts.map((prompt) => prompt.name)).toEqual(
      expect.arrayContaining([
        "find_saves",
        "summarize_folder",
        "recent_saves",
        "tidy_library",
        "wrap_up",
      ]),
    );
    const recent = await call("prompts/get", {
      name: "recent_saves",
      arguments: { days: "3" },
    });
    expect(JSON.stringify(recent)).toContain("last 3 days");
    const wrapUp = JSON.stringify(
      await call("prompts/get", {
        name: "wrap_up",
        arguments: { scope: "project:pond" },
      }),
    );
    expect(wrapUp).toContain("recall");
    expect(wrapUp).toContain(String.raw`scope \"project:pond\"`);
  });
});

function nativeSqliteAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .sort()
    .map((file) => {
      const path = join(root, file);
      const stat = statSync(path);
      return {
        file,
        size: stat.size,
        mtime: stat.mtimeMs,
        sha256: stat.isFile()
          ? createHash("sha256").update(readFileSync(path)).digest("hex")
          : null,
      };
    });
}

function seed(root: string, appData: string, id: string, indexed = true) {
  const path = join(root, id + ".pond");
  mkdirSync(path);
  writeFileSync(
    join(path, "metadata.json"),
    JSON.stringify({ id, name: "Pond " + id }),
  );
  writeBundleJson(join(path, "settings.json"), {});
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  if (id === "B") {
    const item = join(path, "items", "shared.info");
    mkdirSync(item, { recursive: true });
    writeFileSync(join(item, "cover.png"), image);
  }
  if (indexed) {
    const db = new Database(join(appData, "indexes", id + ".db"));
    try {
      initializePondSchema(db, () => false);
      db.prepare(
        "INSERT INTO saves (id, source, source_id, url, title, status, saved_at) VALUES ('shared','web','shared','https://example.com',?,'complete',1700000000000)",
      ).run("Save " + id);
      if (id === "B") {
        db.exec(`
          INSERT INTO folders (id, name) VALUES ('folder', 'Folder B');
          INSERT INTO saved_views (id, name) VALUES ('view', 'View B');
          INSERT INTO saves (id, source, source_id, url, title, status, saved_at)
            VALUES ('copy-B','web','copy','https://example.org','Copy B','complete',1600000000000);
        `);
        db.prepare("UPDATE saves SET tags = ?, files = ?").run(
          JSON.stringify(["Tag B"]),
          JSON.stringify([
            {
              path: "cover.png",
              kind: "image",
              mimeType: "image/png",
              sha256: "b".repeat(64),
              size: image.length,
            },
          ]),
        );
      }
    } finally {
      db.close();
    }
  }
  return path;
}

describe.skipIf(!nativeSqliteAvailable())("reading a selected Library", () => {
  let a = "";
  let b = "";
  let c = "";
  let root = "";
  let appData = "";
  let history = "";
  let indexDir = "";
  let index = "";
  let call: Awaited<ReturnType<typeof connect>>["call"];
  let defaults: LibraryAccess;
  let off: LibraryAccess;
  const cards = { ids: ["shared"] };
  const guest = { id: "B", name: "Pond B" };

  beforeAll(async () => {
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    root = app.getPath("home");
    appData = app.getPath("userData");
    history = join(appData, "recent-libraries.json");
    indexDir = join(appData, "indexes");
    index = join(indexDir, "B.db");
    a = seed(root, appData, "A");
    b = seed(root, appData, "B");
    c = seed(root, appData, "C");
    const d = seed(root, appData, "D", false);
    const hidden = seed(root, appData, "hidden", false);
    writeFileSync(
      join(d, "metadata.json"),
      JSON.stringify({ id: "D", name: "Pond B" }),
    );
    writeFileSync(
      history,
      JSON.stringify(
        [a, b, c, d, hidden].map((path, lastOpened) => ({
          path,
          lastOpened,
          hidden: path === hidden,
        })),
      ),
    );
    writeLibraryPointer(a);
    ({ call } = await connect());
    ({ defaults } = (await getPrefs()).agent.mcpAccess);
    off = { ...defaults, search: false };
    return () => {
      closeDb();
      invalidatePaths();
      invalidatePrefs();
    };
  });

  beforeEach(async () => {
    writeLibraryPointer(a);
    await setPrefs({
      agent: {
        mcpAccess: {
          libraries: { A: defaults, B: defaults, C: defaults, D: defaults },
        },
      },
    });
  });

  const indexFiles = (id = "B") =>
    snapshot(indexDir).filter(({ file }) => file.startsWith(id + ".db"));
  async function tool(name: string, args: JsonObject = {}, error = false) {
    const reply = z
      .object({
        isError: z.boolean().optional(),
        content: z.array(z.object({ text: z.string() })),
      })
      .parse(await call("tools/call", { name, arguments: args }));
    const text = reply.content[0]?.text ?? "";
    expect(Boolean(reply.isError), name + " " + text).toBe(error);
    return z.json().parse(JSON.parse(text));
  }
  const selected = (name: string, args: JsonObject = {}) =>
    tool(name, { ...args, library: "B" });
  const read = (library?: string) =>
    tool("read_save", library ? { id: "shared", library } : { id: "shared" });
  const copies = () =>
    readdirSync(join(appData, "pond-cache"), {
      recursive: true,
      encoding: "utf8",
    })
      .filter((file) => file.endsWith("index.db"))
      .sort();

  it("lists Libraries and never touches the index of one it can't search", async () => {
    expect(await tool("list_libraries")).toMatchObject({
      libraries: [
        { id: "A", open: true },
        {
          id: "B",
          name: "Pond B",
          open: false,
          indexed: true,
          available: true,
          lastOpened: 1,
        },
        { id: "C", open: false },
        { id: "D", indexed: false },
      ],
    });
    expect(await tool("show_saves", { ...cards, library: "A" })).toEqual(
      await tool("show_saves", cards),
    );
    expect(copies()).toEqual([]);
    await setPrefs({ agent: { mcpAccess: { libraries: { B: off } } } });
    // Even a stat of this index would fail with ELOOP.
    renameSync(index, index + ".saved");
    symlinkSync(index, index);
    expect(
      await tool("read_save", { id: "shared", library: "B" }, true),
    ).toMatchObject({ reason: "library_unknown" });
    expect(copies()).toEqual([]);
    rmSync(index);
    renameSync(index + ".saved", index);
    await setPrefs({ agent: { mcpAccess: { libraries: { B: defaults } } } });
    const orphan = join(appData, "pond-cache", "mcp-index-2147483647-abcdef");
    mkdirSync(orphan);
    expect(await read("B")).toMatchObject({
      library: guest,
      save: { title: "Save B" },
    });
    expect(existsSync(orphan)).toBe(false);
    expect(await tool("library_overview")).toMatchObject({
      library: { id: "A" },
      saves: 1,
    });
    expect(await read()).toMatchObject({ save: { title: "Save A" } });
  });

  it("applies each Library's own access", async () => {
    await setPrefs({
      agent: {
        mcpAccess: {
          libraries: { B: { ...defaults, search: false, remember: true } },
        },
      },
    });
    expect(await tool("list_libraries")).toMatchObject({
      libraries: [{ id: "A", access: defaults }, { id: "C" }, { id: "D" }],
    });
    const deniedB = () =>
      tool("read_save", { id: "shared", library: "B" }, true);
    expect(await deniedB()).toMatchObject({ reason: "library_unknown" });
    expect(await read()).toMatchObject({ save: { title: "Save A" } });
    removeRecentLibrary(history, b);
    expect(await deniedB()).toMatchObject({ reason: "library_unknown" });
    recordRecentLibrary(history, b);
    expect(await deniedB()).toMatchObject({ reason: "library_unknown" });
    await setPrefs({
      agent: {
        mcpAccess: { libraries: { A: { ...defaults, search: false } } },
      },
    });
    expect(await tool("list_libraries")).toMatchObject({
      libraries: [{ id: "C" }, { id: "D" }],
    });
    expect(await tool("read_save", { id: "shared" }, true)).toMatchObject({
      error: expect.stringContaining("Search Saves is off"),
    });
    expect(
      await tool("read_save", { id: "shared", library: "A" }, true),
    ).toMatchObject({ reason: "library_unknown" });
    expect(await read("C")).toMatchObject({ save: { title: "Save C" } });
    await setPrefs({
      agent: { mcpAccess: { libraries: { C: off, D: off } } },
    });
    expect(await tool("list_libraries", {}, true)).toEqual({
      error: expect.stringContaining("Search Saves is off"),
    });
  });

  it("follows the open Library while reading others", async () => {
    expect(await read()).toMatchObject({ save: { title: "Save A" } });
    writeLibraryPointer(c);
    expect(await read("C")).toMatchObject({ save: { title: "Save C" } });
    expect(
      await Promise.all([read("B"), read(), read("A"), read("B")]),
    ).toMatchObject([
      { save: { title: "Save B" } },
      { save: { title: "Save C" } },
      { save: { title: "Save A" } },
      { save: { title: "Save B" } },
    ]);
  });

  it("answers every read tool without changing the Library", async () => {
    const original = indexFiles();
    const before = snapshot(b);
    expect(await read("B")).toMatchObject({ library: guest });
    const indexes = snapshot(indexDir);
    const cached = copies();
    const save = { title: "Save B" };
    expect(await read("B")).toMatchObject({ save });
    expect(await selected("library_overview")).toMatchObject({ saves: 2 });
    expect(
      await selected("query_library", {
        include: ["saves"],
        orderFolderId: "unused",
      }),
    ).toMatchObject({
      ids: ["shared", "copy-B"],
    });
    expect(await selected("search_library")).toMatchObject({
      saves: expect.arrayContaining([expect.objectContaining(save)]),
    });
    expect(await selected("grep_library", { query: "Copy" })).toMatchObject({
      hits: [{ id: "copy-B" }],
    });
    expect(await selected("list_folders")).toMatchObject({
      folders: [{ name: "Folder B" }],
    });
    expect(await selected("list_tags")).toMatchObject({
      tags: [{ name: "Tag B", count: 2 }],
    });
    expect(await selected("list_views")).toMatchObject({
      views: [{ name: "View B" }],
    });
    expect(await selected("find_duplicates")).toMatchObject({
      groups: [{ ids: expect.arrayContaining(["shared", "copy-B"]) }],
    });
    expect(await selected("show_saves", cards)).toMatchObject({
      library: guest,
      saves: [save],
    });
    const view = await call("tools/call", {
      name: "view_saves",
      arguments: { ...cards, size: "small", library: "B" },
    });
    const [, image] = z
      .object({
        content: z.tuple([
          z.object({ text: z.string().includes("Save B") }),
          z.object({
            type: z.literal("image"),
            mimeType: z.literal("image/webp"),
            data: z.string().min(1),
          }),
        ]),
      })
      .parse(view).content;
    expect(await selected("preview_save", { id: "shared" })).toMatchObject({
      dataUrl: "data:image/webp;base64," + image.data,
    });
    expect(copies()).toEqual(cached);
    expect(snapshot(indexDir)).toEqual(indexes);
    expect(snapshot(b)).toEqual(before);
    expect(indexFiles()).toEqual(original);
  });

  it("refreshes its copy when the index changes and refuses a stale one", async () => {
    const indexC = join(indexDir, "C.db");
    expect(await read("C")).toMatchObject({ save: { title: "Save C" } });
    const cached = copies();
    const writer = new Database(indexC);
    try {
      writer.pragma("journal_mode = WAL");
      writer.exec("UPDATE saves SET title = 'New title'");
      const live = indexFiles("C");
      expect(await read("C")).toMatchObject({ save: { title: "New title" } });
      expect(indexFiles("C")).toEqual(live);
      const refreshed = copies();
      expect(refreshed).toHaveLength(cached.length);
      expect(refreshed).not.toEqual(cached);
      writer.exec("UPDATE saves SET title = 'WAL edit'");
      expect(await read("C")).toMatchObject({ save: { title: "WAL edit" } });
      expect(copies()).not.toEqual(refreshed);
    } finally {
      writer.close();
    }
    utimesSync(indexC, 1, 1);
    const stale = indexFiles("C");
    expect(await tool("query_library", { library: "C" }, true)).toMatchObject({
      reason: "library_index_stale",
    });
    expect(indexFiles("C")).toEqual(stale);
    expect(copies()).toHaveLength(cached.length - 1);
  });

  it("explains why a Library can't be read", async () => {
    await setPrefs({
      agent: { mcpAccess: { libraries: { B: off, D: off } } },
    });
    expect(await tool("list_libraries")).toMatchObject({
      libraries: [{ id: "A" }, { id: "C" }],
    });
    await setPrefs({
      agent: { mcpAccess: { libraries: { B: defaults, D: defaults } } },
    });
    for (const library of ["unknown", "hidden", "Pond B", b]) {
      expect(await tool("library_overview", { library }, true)).toMatchObject({
        reason: "library_unknown",
      });
    }
    expect(
      await tool("library_overview", { library: "D" }, true),
    ).toMatchObject({
      reason: "library_unindexed",
      error: expect.stringMatching(/open.*Pond/i),
    });
    expect(existsSync(join(indexDir, "D.db"))).toBe(false);
    writeFileSync(history, "[]");
    expect(
      await tool("read_save", { id: "shared", library: "B" }, true),
    ).toMatchObject({ reason: "library_unknown" });
    writeFileSync(history, JSON.stringify([{ path: b, lastOpened: 1 }]));
    renameSync(b, join(root, "offline"));
    expect(
      await tool("library_overview", { library: "B" }, true),
    ).toMatchObject({ reason: "library_unavailable" });
  });
});

it.skipIf(!nativeSqliteAvailable())(
  "routes one capture by Library and publishes only the request for a closed Library",
  async () => {
    const root = app.getPath("home");
    const data = app.getPath("userData");
    const active = seed(root, data, "active");
    const closed = seed(root, data, "closed", false);
    const before = snapshot(closed);
    const original = pondOperationCatalog();
    vi.stubEnv("POND_SANDBOX", root);
    let server: Awaited<ReturnType<typeof startNativeServer>> | null = null;
    try {
      writeLibraryPointer(active);
      writeFileSync(
        join(data, "recent-libraries.json"),
        JSON.stringify([{ path: closed, lastOpened: 1 }]),
      );
      invalidatePaths();
      invalidatePrefs();
      const { defaults } = (await getPrefs()).agent.mcpAccess;
      const grant = async (edit: boolean, search = true) =>
        setPrefs({
          agent: {
            mcpAccess: {
              libraries: {
                active: { ...defaults, edit: true },
                closed: { ...defaults, edit, search },
              },
            },
          },
        });
      await grant(false);
      const { call } = await connect();
      async function tool(name: string, args: JsonObject = {}) {
        const reply = z
          .object({ content: z.array(z.object({ text: z.string() })) })
          .parse(await call("tools/call", { name, arguments: args }));
        return z.json().parse(JSON.parse(reply.content[0]?.text ?? ""));
      }
      const url = "https://example.org/queued";
      const args = { url, library: "closed" };
      expect(await tool("save", args)).toMatchObject({ reason: "forbidden" });
      await grant(true, false);
      expect(await tool("save", args)).toMatchObject({
        reason: "library_unknown",
      });
      expect(snapshot(closed)).toEqual(before);
      await grant(true);
      const queued = await tool("save", args);
      const { requestId } = z
        .object({ requestId: z.string(), status: z.literal("queued") })
        .parse(queued);
      expect(await tool("save", args)).toEqual(queued);
      expect(await tool("list_libraries")).toMatchObject({
        libraries: [
          { id: "active" },
          { id: "closed", pending: [{ requestId, url }] },
        ],
      });
      expect(
        snapshot(closed).filter((item) => !item.file.startsWith("requests")),
      ).toEqual(before);
      registerPondOperations({ libraryId, operations: intakeOperations });
      server = await startNativeServer();
      expect(await tool("save", { url })).toMatchObject({
        status: "saved",
        libraryId: "active",
        saveId: expect.any(String),
        requestId: null,
      });
      const filePath = join(root, "sample.png");
      await sharp({
        create: { width: 10, height: 10, channels: 3, background: "blue" },
      })
        .png()
        .toFile(filePath);
      const hidden = join(root, ".hidden.png");
      const symlink = join(root, "linked.png");
      writeFileSync(hidden, "hidden");
      symlinkSync(filePath, symlink);
      for (const invalid of [
        join(root, "missing.png"),
        symlink,
        root,
        hidden,
        "sample.png",
      ]) {
        for (const library of ["active", "closed"]) {
          expect(
            await tool("save", { library, filePath: invalid }),
            invalid,
          ).toMatchObject({
            reason: "invalid_request",
            error: expect.stringContaining("absolute path"),
          });
        }
      }
      expect(await tool("save", { library: "active", filePath })).toMatchObject(
        { status: "saved", saveId: expect.any(String) },
      );
      expect(existsSync(join(active, "requests"))).toBe(false);
      await stopNativeServer(server);
      server = null;

      /** A Pond server answers on the same socket and saves through the requests folder it empties. */
      server = await startNativeServer({
        dispatch: async () => ({
          ok: true,
          data: {
            ok: false,
            reason: "library_held",
            error: "A Pond server (process 7) has this Library open.",
          },
        }),
      });
      expect(
        await tool("save", { url: "https://example.org/through-a-server" }),
      ).toMatchObject({ status: "queued", libraryId: "active" });
      expect(readdirSync(join(active, "requests"))).toHaveLength(1);
      await stopNativeServer(server);
      server = null;
      writeLibraryPointer(closed);

      expect(await tool("save", { filePath })).toMatchObject({
        status: "queued",
        libraryId: "closed",
      });
      expect(
        snapshot(closed).filter((item) => !item.file.startsWith("requests")),
      ).toEqual(before);
      expect(existsSync(join(data, "indexes", "closed.db"))).toBe(false);
    } finally {
      await stopNativeServer(server);
      vi.unstubAllEnvs();
      registerPondOperations(original);
      closeDb();
      invalidatePaths();
      invalidatePrefs();
    }
  },
);

it.skipIf(!nativeSqliteAvailable())(
  "keeps a closed Library readable after its first queued request",
  async () => {
    const root = app.getPath("home");
    const data = app.getPath("userData");
    const open = seed(root, data, "reading");
    const closed = seed(root, data, "queued");
    try {
      writeLibraryPointer(open);
      writeFileSync(
        join(data, "recent-libraries.json"),
        JSON.stringify([{ path: closed, lastOpened: 1 }]),
      );
      invalidatePaths();
      invalidatePrefs();
      const { defaults } = (await getPrefs()).agent.mcpAccess;
      await setPrefs({
        agent: {
          mcpAccess: { libraries: { queued: { ...defaults, edit: true } } },
        },
      });
      const { call } = await connect();
      const tool = async (name: string, args: JsonObject) =>
        JSON.stringify(await call("tools/call", { name, arguments: args }));
      const read = () => tool("read_save", { id: "shared", library: "queued" });
      expect(await read()).toContain("Save queued");
      expect(
        await tool("save", { url: "https://example.org/a", library: "queued" }),
      ).toContain("requestId");
      expect(await read()).toContain("Save queued");
    } finally {
      closeDb();
      invalidatePaths();
      invalidatePrefs();
    }
  },
);
