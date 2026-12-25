import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS, saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { nativeOperations } from "../../native/operations";
import { invalidatePaths, resolvePaths } from "../../paths";
import { executeBatch } from "../executor";
import { persistSave } from "../persist-save";
import { invalidatePrefs, setPrefs } from "../prefs";
import { intakeFor } from "../rules/ledger";
import { createRule } from "../rules/store";
import { intakeOperations } from "./intake";
import { previewOperation, runOperation } from "./operation-gateway";
import {
  applyPondOperation,
  pondOperationCatalog,
  registerPondOperations,
} from "./operations";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const original = pondOperationCatalog();
let library = "test";
const ports = nativeOperations(
  async () => ({
    ...DEFAULT_PREFS,
    agent: {
      ...DEFAULT_PREFS.agent,
      mcpAccess: {
        defaults: { ...DEFAULT_PREFS.agent.mcpAccess.defaults, edit: true },
        libraries: {},
      },
    },
  }),
  async () => [],
);
async function add(intent: string, urls: Array<string>, client = ports) {
  const request = { operation: "saves.addLinks", arguments: { intent, urls } };
  const { token } = z
    .object({ token: z.string() })
    .parse(await client.preview(request));
  return client.run({ ...request, token, expectedCount: urls.length });
}

const read = (offset: number) =>
  ports.run({
    operation: "saves.intakeSettings",
    arguments: { limit: 1, offset },
  });
const inbox = { enabled: true, captures: true, imports: false };
const rule = (channel: string) => ({
  name: channel,
  channels: [channel],
  accountScoped: false,
  conditional: false,
  actions: [
    { kind: "addTags", tags: ["Filed"] },
    { kind: "addToFolder", folderId: "reading" },
  ],
});

describe.skipIf(!nativeAvailable())("agent link intake", () => {
  let dir = "";
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "pond-agent-intake-"));
    app.setPath("userData", dir);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(dir, "Test.pond"), dir);
    registerPondOperations({
      libraryId: () => library,
      operations: intakeOperations,
    });
    await setPrefs({
      inbox: { enabled: true, channels: { captures: true, imports: false } },
    });
    for (const channel of ["captures", "imports", "sync"] as const) {
      createRule({
        name: channel,
        enabled: true,
        trigger: { kind: "newSave", channels: [channel], ownerId: null },
        conditions: { combinator: "and", rules: [] },
        actions: [
          { kind: "addTags", tags: ["Filed"] },
          { kind: "addToFolder", folderId: "reading" },
        ],
      });
    }
    createRule({
      name: "Off",
      enabled: false,
      trigger: { kind: "newSave", channels: ["imports"], ownerId: null },
      conditions: { combinator: "and", rules: [] },
      actions: [{ kind: "favorite" }],
    });
  });
  afterAll(async () => {
    registerPondOperations(original);
    closeDb();
    (await getGlobalDb()).$raw.close();
    invalidatePrefs();
    invalidatePaths();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  it("pages enabled Rules and exposes only effective Inbox settings and summaries", async () => {
    expect(await read(0)).toEqual({
      inbox,
      rules: [rule("captures")],
      total: 2,
      nextOffset: 1,
    });
    expect(await read(1)).toEqual({
      inbox,
      rules: [rule("imports")],
      total: 2,
      nextOffset: null,
    });
    await setPrefs({ inbox: { enabled: false } });
    expect(await read(0)).toMatchObject({
      inbox: { enabled: false, captures: false, imports: false },
    });
    await setPrefs({ inbox: { enabled: true } });
  });

  it.each([
    ["capture", "review"],
    ["import", null],
  ] as const)(
    "routes %s links to Inbox and Rules and preserves existing Saves",
    async (intent, state) => {
      const url = "https://example.org/" + intent;
      const db = await getDb();
      const result = await add(intent, [url, url + "#section"]);
      const { id } = z
        .object({ results: z.array(z.object({ id: z.string() })) })
        .parse(result).results[0]!;
      expect(result).toEqual({
        intent,
        failed: 0,
        ignored: 0,
        results: [
          { index: 0, outcome: "created", id, status: "ingesting" },
          { index: 1, outcome: "existing", id, status: "ingesting" },
        ],
      });
      const row = () => db.select().from(saves).where(eq(saves.id, id)).get();
      expect(row()?.inboxState).toBe(state);
      expect(intakeFor(db.$raw, id)?.channel).toBe(intent + "s");
      await persistSave(
        id,
        { status: "complete", notes: "My note", tags: ["Blue"] },
        { actorReason: "test" },
      );
      expect(await add(intent, [url])).toMatchObject({
        results: [{ id, outcome: "existing", status: "complete" }],
      });
      /** Rules run on a timer, so on a slow machine they may have added their own tag by now. */
      expect(row()).toMatchObject({
        notes: "My note",
        tags: expect.arrayContaining(["Blue"]),
      });
      await executeBatch([
        {
          kind: "trash",
          model: "save",
          id,
          meta: { actor: "user", actorReason: "test" },
        },
      ]);
      expect(await add("import", [url])).toMatchObject({
        failed: 0,
        ignored: 1,
        results: [{ id, outcome: "ignored" }],
      });
      expect(row()?.deletedAt).toBeTruthy();
      expect(await add("capture", [url])).toMatchObject({
        results: [{ id, outcome: "restored" }],
      });
      expect(row()?.deletedAt).toBeNull();
    },
  );

  it("returns all 100 results inside the agent response limit", async () => {
    const urls = Array.from(
      { length: 100 },
      () => "https://example.org/repeated",
    );
    const result = await add("import", urls);
    expect(JSON.stringify(result).length).toBeLessThan(16_000);
    expect(result).toMatchObject({
      failed: 0,
      ignored: 0,
      results: expect.arrayContaining([
        {
          index: 99,
          outcome: "existing",
          id: expect.any(String),
          status: "ingesting",
        },
      ]),
    });
  });

  it("keeps a write error private and saves the remaining links", async () => {
    const db = await getDb();
    db.$raw.exec(`CREATE TEMP TRIGGER fail_link BEFORE INSERT ON saves
        WHEN new.url='https://example.org/error'
        BEGIN SELECT RAISE(ABORT, 'secret'); END`);
    try {
      const result = await add("capture", [
        "https://example.org/error",
        "https://example.org/good",
      ]);
      expect(result).toMatchObject({
        failed: 1,
        ignored: 0,
        results: [
          { index: 0, outcome: "failed", code: "enqueue_failed" },
          { index: 1, outcome: "created" },
        ],
      });
      expect(JSON.stringify(result)).not.toContain("secret");
    } finally {
      db.$raw.exec("DROP TRIGGER fail_link");
    }
  });

  it.each(["Fish", "Local API"])(
    "stops a %s batch when the Library changes",
    async (caller) => {
      const db = await getDb();
      const catalog = pondOperationCatalog();
      const urls = ["a", "b"].map(
        (key) =>
          "https://example.org/" + encodeURIComponent(caller) + "/" + key,
      );
      const saved = () =>
        db
          .select({ url: saves.url })
          .from(saves)
          .all()
          .filter((row) => urls.includes(row.url));
      registerPondOperations({
        ...catalog,
        libraryId: () => (saved().length ? "changed" : "original"),
      });
      const request = {
        operation: "saves.addLinks",
        arguments: { intent: "import", urls },
      };
      try {
        const result =
          caller === "Fish"
            ? await applyPondOperation({ ...request, libraryId: "original" })
            : await runOperation({
                ...request,
                token: previewOperation(request).token,
              });
        expect(result).toMatchObject({
          failed: 1,
          results: [
            { index: 0, outcome: "created" },
            { index: 1, outcome: "failed", code: "library_mismatch" },
          ],
        });
        expect(saved()).toEqual([{ url: urls[0] }]);
      } finally {
        registerPondOperations(catalog);
      }
    },
  );

  it.each(["mcpSearch", "mcpEdit", "library"])(
    "stops after the first link when %s changes",
    async (change) => {
      const db = await getDb();
      const urls = ["a", "b", "c"].map(
        (key) => "https://example.org/" + change + "/" + key,
      );
      const saved = () =>
        db
          .select({ url: saves.url })
          .from(saves)
          .all()
          .filter((row) => urls.includes(row.url));
      const client = nativeOperations(
        async () => {
          const agent = {
            ...DEFAULT_PREFS.agent,
            mcpAccess: {
              defaults: {
                ...DEFAULT_PREFS.agent.mcpAccess.defaults,
                edit: true,
              },
              libraries: {},
            },
          };
          if (saved().length) {
            if (change === "library") library = "other";
            else if (change === "mcpSearch")
              agent.mcpAccess.defaults.search = false;
            else agent.mcpAccess.defaults.edit = false;
          }
          return { ...DEFAULT_PREFS, agent };
        },
        async () => [],
      );
      const code = change === "library" ? "library_mismatch" : "forbidden";
      expect(await add("capture", urls, client)).toMatchObject({
        results: [
          { index: 0, outcome: "created" },
          { index: 1, outcome: "failed", code },
          { index: 2, outcome: "failed", code },
        ],
      });
      expect(saved()).toEqual([{ url: urls[0] }]);
    },
  );
});
