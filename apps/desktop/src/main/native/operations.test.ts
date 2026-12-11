import { DEFAULT_PREFS } from "@pond/schema";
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
  const agent = { ...DEFAULT_PREFS.agent, mcpEdit: true, mcpExport: false };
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
      async () => ({ ...DEFAULT_PREFS, agent }),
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
  agent.mcpEdit = false;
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
  agent.mcpSearch = false;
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
  expect(JSON.stringify(bulk)).not.toContain("purge");
  for (const operation of [
    "settings.setPrefs",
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
