import { DEFAULT_PREFS } from "@pond/schema";
import type { JsonObject } from "@pond/schema/json";
import { afterEach, expect, it } from "vitest";
import { z } from "zod";
import {
  previewOperation,
  runOperation,
} from "../core/agent/operation-gateway";
import {
  pondOperationCatalog,
  registerPondOperations,
} from "../core/agent/operations";
import { pondOperations } from "../ipc/queries/registry";
import { nativeOperations } from "./operations";

const original = pondOperationCatalog();
afterEach(() => registerPondOperations(original));

function fixture() {
  const agent = {
    ...DEFAULT_PREFS.agent.mcpAccess.defaults,
    edit: true,
    export: false,
  };
  const tagged = ["a"];
  const changes: Array<string> = [];
  const library = { id: "library" };
  registerPondOperations({
    libraryId: () => library.id,
    operations: pondOperations().map((entry) => ({
      ...entry,
      execute: async () => {
        changes.push(entry.name);
        return entry.name;
      },
    })),
  });
  return {
    agent,
    library,
    changes,
    tagged,
    ports: nativeOperations(
      async () => ({
        ...DEFAULT_PREFS,
        agent: {
          ...DEFAULT_PREFS.agent,
          mcpAccess: { defaults: agent, libraries: {} },
        },
      }),
      async () => tagged,
    ),
  };
}

it("rechecks Edit Library when applying a preview", async () => {
  const { agent, changes, ports } = fixture();
  const request = { operation: "tags.delete", arguments: { name: "blue" } };
  const { token } = z
    .object({ token: z.string() })
    .parse(await ports.preview(request));
  agent.edit = false;
  await expect(ports.run({ ...request, token })).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(ports.preview(request)).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(changes).toEqual([]);
  await expect(
    ports.run({ operation: "tags.list", arguments: {} }),
  ).resolves.toBe("tags.list");
  agent.search = false;
  await expect(ports.list()).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    ports.run({ operation: "tags.list", arguments: {} }),
  ).rejects.toMatchObject({ code: "forbidden" });
});

it("only exposes reversible bulk edits and Library reads", async () => {
  const { ports, changes } = fixture();
  const entries = z
    .array(
      z.object({
        name: z.string(),
        inputSchema: z.json(),
        description: z.string(),
      }),
    )
    .parse(await ports.list());
  const bulk = entries.find((item) => item.name === "saves.bulkEdit");
  expect(bulk).toBeDefined();
  for (const term of [
    "Inbox",
    "snooze",
    "favorite",
    "rating",
    "tags",
    "notes",
    "Trash",
    "restore",
  ])
    expect(bulk?.description).toContain(term);
  expect(JSON.stringify(bulk)).not.toContain("purge");
  for (const operation of [
    "settings.setPrefs",
    "saves.get",
    "saves.getMany",
    "saves.list",
    "saves.listPage",
    "saves.query",
    "saves.queryCount",
    "saves.queryIds",
    "saves.emptyTrash",
    "folders.delete",
    "agent.messages",
    "library.openInFinder",
  ]) {
    expect(entries.some((item) => item.name === operation)).toBe(false);
    await expect(ports.run({ operation, arguments: {} })).rejects.toMatchObject(
      { code: "operation_not_found" },
    );
  }
  const purge = {
    operation: "saves.bulkEdit",
    arguments: { ids: ["a"], operation: { kind: "purge" } },
  };
  await expect(ports.preview(purge)).rejects.toMatchObject({
    code: "invalid_request",
  });
  await expect(
    ports.run({ ...purge, token: previewOperation(purge).token }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(changes).toEqual([]);
});

const badEdits: Array<[string, JsonObject]> = [
  ["saves.setDerived", { items: [{ id: "a", caption: "A bicycle." }] }],
  ["saves.setDerived", { model: "model", items: [] }],
  ["saves.setDerived", { model: "model", items: [{ id: "a" }] }],
  ["saves.setDerived", { model: "model", items: [{ id: "a", ocrText: " " }] }],
  [
    "saves.setDerived",
    { model: "model", items: [{ id: "a", caption: "x".repeat(501) }] },
  ],
  [
    "saves.setDerived",
    {
      model: "model",
      items: [
        { id: "a", transcript: "One." },
        { id: "a", transcript: "Two." },
      ],
    },
  ],
  ["folders.fileFromInbox", { saveIds: ["a"] }],
  ["folders.fileFromInbox", { saveIds: ["a"], folderId: "folder" }],
  ["folders.fileFromInbox", { saveIds: ["a"], folderIds: "folder" }],
  ["folders.fileFromInbox", { saveIds: ["a"], folderIds: [] }],
  ["folders.fileFromInbox", { saveIds: ["a"], folderIds: [" "] }],
  ["folders.addSaves", { saveIds: ["a"], folderId: null }],
  ["folders.createWithSaves", { saveIds: ["a"], name: false }],
  ["tags.rename", { from: "old" }],
  ["tags.rename", { from: ["a", "b"], to: "new" }],
  ["tags.merge", { from: ["a", " "], to: "new" }],
  ["tags.delete", { name: [] }],
  ["tags.delete", { name: ["a", "b"], dryRun: true }],
  ["tags.merge", { from: "old", to: 1 }],
  ["tags.delete", { name: "old", dryRun: true }],
  [
    "saves.bulkEdit",
    { ids: ["a"], operation: { kind: "trash", dryRun: true } },
  ],
  [
    "saves.bulkEdit",
    { ids: ["a"], operation: { kind: "tags", tags: ["Work"], dry_run: true } },
  ],
];

it("previews the submitted Saves and requires Edit Library for derived text", async () => {
  const { agent, changes, ports } = fixture();
  const request = {
    operation: "saves.setDerived",
    arguments: {
      model: "model",
      items: Array.from({ length: 100 }, (_, index) => ({
        id: `save-${index}`,
        caption: "A bicycle.",
      })),
    },
  };
  const preview = z
    .object({
      token: z.string(),
      count: z.number(),
      largeSelection: z.boolean(),
    })
    .parse(await ports.preview(request));
  expect(preview).toMatchObject({ count: 100, largeSelection: true });
  expect(changes).toEqual([]);
  await expect(
    ports.run({ ...request, token: preview.token }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  agent.edit = false;
  await expect(
    ports.run({ ...request, token: preview.token, expectedCount: 100 }),
  ).rejects.toMatchObject({ code: "forbidden" });
  agent.edit = true;
  await expect(
    ports.run({ ...request, token: preview.token, expectedCount: 100 }),
  ).resolves.toBe("saves.setDerived");
  expect(changes).toEqual(["saves.setDerived"]);
});

it.each(badEdits)(
  "rejects an incomplete or misspelled %s request %#",
  async (operation, args) => {
    const { ports, changes } = fixture();
    const request = { operation, arguments: args };
    await expect(ports.preview(request)).rejects.toMatchObject({
      code: "invalid_request",
    });
    await expect(ports.run(request)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(changes).toEqual([]);
  },
);

it("reserves the reason for an edit for Pond", async () => {
  const { ports, changes } = fixture();
  const request = {
    operation: "saves.bulkEdit",
    arguments: {
      ids: ["a"],
      operation: { kind: "trash" },
      actorReason: "library-scan",
    },
  };
  await expect(ports.preview(request)).rejects.toMatchObject({
    code: "invalid_request",
  });
  const token = previewOperation(request).token;
  await expect(ports.run({ ...request, token })).rejects.toMatchObject({
    code: "invalid_request",
  });
  expect(changes).toEqual([]);
});

it("binds a single use preview to its arguments and Library", async () => {
  const { ports, changes, library } = fixture();
  const request = { operation: "tags.delete", arguments: { name: "blue" } };
  const preview = async () =>
    z.object({ token: z.string() }).parse(await ports.preview(request)).token;
  const stale = { code: "stale_preview" };
  await expect(ports.run(request)).rejects.toMatchObject(stale);
  await expect(
    ports.run({
      ...request,
      arguments: { name: "green" },
      token: await preview(),
    }),
  ).rejects.toMatchObject(stale);
  const first = await preview();
  library.id = "another";
  await expect(ports.run({ ...request, token: first })).rejects.toMatchObject(
    stale,
  );
  const token = await preview();
  await expect(ports.run({ ...request, token })).resolves.toBe("tags.delete");
  await expect(ports.run({ ...request, token })).rejects.toMatchObject(stale);
  expect(changes).toEqual(["tags.delete"]);
});

const tokenSchema = z.object({ token: z.string() });
it("keeps preview tokens separate from the Local API", async () => {
  const { ports } = fixture();
  const request = { operation: "tags.delete", arguments: { name: "blue" } };
  const { token } = tokenSchema.parse(await ports.preview(request));
  await expect(runOperation({ ...request, token })).rejects.toMatchObject({
    code: "stale_preview",
  });
  await expect(
    ports.run({ ...request, token: previewOperation(request).token }),
  ).rejects.toMatchObject({ code: "stale_preview" });
});

it("does not apply a tag preview to newly tagged Saves", async () => {
  const { ports, tagged, changes } = fixture();
  const request = {
    operation: "tags.merge",
    arguments: { from: "blue", to: "azure" },
  };
  const { token } = tokenSchema.parse(await ports.preview(request));
  tagged.push("b");
  await expect(ports.run({ ...request, token })).rejects.toMatchObject({
    code: "stale_preview",
  });
  expect(changes).toEqual([]);
});

it.each([
  [99, false],
  [100, true],
  [5000, true],
] as const)(
  "checks %i distinct Saves even with duplicate IDs",
  async (count, largeSelection) => {
    const { ports, changes } = fixture();
    const ids = Array.from({ length: count }, (_, index) => String(index));
    const request = {
      operation: "saves.bulkEdit",
      arguments: { ids: [...ids, "0"], operation: { kind: "trash" } },
    };
    const preview = await ports.preview(request);
    expect(preview).toMatchObject({ count, largeSelection });
    const { token } = tokenSchema.parse(preview);
    await expect(
      ports.run({ ...request, token, expectedCount: count - 1 }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(changes).toEqual([]);
    await ports.run({ ...request, token, expectedCount: count });
    expect(changes).toEqual(["saves.bulkEdit"]);
  },
);

it("rejects a bulk tag preview if the affected Saves change but the count stays the same", async () => {
  const { ports, tagged, changes } = fixture();
  const request = {
    operation: "tags.delete",
    arguments: { name: ["red", "blue"] },
  };
  const { token } = tokenSchema.parse(await ports.preview(request));
  tagged[0] = "b";
  await expect(
    ports.run({ ...request, token, expectedCount: 1 }),
  ).rejects.toMatchObject({
    code: "stale_preview",
  });
  expect(changes).toEqual([]);
});

it("counts the Saves behind a tag", async () => {
  const { ports, tagged } = fixture();
  tagged.push(...Array.from({ length: 99 }, (_, i) => String(i)));
  const request = { operation: "tags.delete", arguments: { name: "blue" } };
  const preview = await ports.preview(request);
  expect(preview).toMatchObject({ count: 100, largeSelection: true });
  const { token } = tokenSchema.parse(preview);
  await expect(ports.run({ ...request, token })).rejects.toMatchObject({
    code: "invalid_request",
  });
});

const url = "https://example.org/";
const links = {
  operation: "saves.addLinks",
  arguments: { intent: "capture", urls: [url] },
};

const invalidLinks: Array<JsonObject> = [
  { urls: [url] },
  { intent: "sync", urls: [url] },
  ...[
    [],
    Array.from({ length: 101 }, () => url),
    ["file:///tmp/doc"],
    ["https://a:b@example.org/"],
    ["http://"],
    ["data:text/plain,hi"],
  ].map((urls) => ({ intent: "import", urls })),
  ...["cookies", "trigger", "files", "seed", "note"].map((key) => ({
    ...links.arguments,
    [key]: "extra",
  })),
];

it.each(invalidLinks)(
  "rejects malformed link requests before review %#",
  async (args) => {
    const { ports } = fixture();
    await expect(
      ports.preview({ operation: links.operation, arguments: args }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  },
);

it("counts submitted links without deduplication or a Save lookup", async () => {
  const { ports, changes } = fixture();
  const request = {
    ...links,
    arguments: {
      intent: "import",
      urls: Array.from({ length: 100 }, () => url),
    },
  };
  const preview = await ports.preview(request);
  expect(preview).toMatchObject({
    count: 100,
    unit: "links",
    largeSelection: true,
  });
  const { token } = tokenSchema.parse(preview);
  await expect(ports.run({ ...request, token })).rejects.toMatchObject({
    code: "invalid_request",
  });
  expect(changes).toEqual([]);
  await ports.run({ ...request, token, expectedCount: 100 });
  expect(changes).toEqual([links.operation]);
});

it("binds link approvals to the intent, URLs and Library", async () => {
  const { ports, library, changes } = fixture();
  const preview = async () =>
    tokenSchema.parse(await ports.preview(links)).token;
  for (const args of [
    { intent: "import", urls: [url] },
    { intent: "capture", urls: [url, url] },
  ]) {
    await expect(
      ports.run({ ...links, arguments: args, token: await preview() }),
    ).rejects.toMatchObject({ code: "stale_preview" });
  }
  const token = await preview();
  library.id = "other";
  await expect(ports.run({ ...links, token })).rejects.toMatchObject({
    code: "stale_preview",
  });
  expect(changes).toEqual([]);
});

it("allows intake reads with Search and requires Edit to add links", async () => {
  const { agent, ports, changes } = fixture();
  const request = { operation: "saves.intakeSettings", arguments: {} };
  const { token } = tokenSchema.parse(await ports.preview(links));
  agent.edit = false;
  await expect(ports.run({ ...links, token })).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(ports.preview(links)).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(ports.run(request)).resolves.toBe(request.operation);
  agent.edit = true;
  agent.search = false;
  await expect(ports.run(request)).rejects.toMatchObject({ code: "forbidden" });
  await expect(ports.run({ ...links, token })).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(changes).toEqual([request.operation]);
});
