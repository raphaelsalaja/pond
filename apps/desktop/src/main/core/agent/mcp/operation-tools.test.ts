import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import type { JSONRPCRequest } from "@modelcontextprotocol/server";
import type { ApiOperationRequest, ApiOperationRun } from "@pond/schema/api";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { McpAccessGroup } from "../mcp-access";
import type { PondReply } from "./app-client";
import { registerOperationTools } from "./operation-tools";
import type { OperationRuntime } from "./operation-tools";

const CATALOG = [
  {
    name: "saves.addLinks",
    description: "Save links or import bookmarks.",
    access: "review",
    inputSchema: { type: "object" },
  },
  {
    name: "tags.list",
    description: "List tags.",
    access: "read",
    inputSchema: { type: "object" },
  },
  {
    name: "tags.delete",
    description: "Delete a tag.",
    access: "review",
    inputSchema: { type: "object" },
  },
];

class FakePond implements OperationRuntime {
  count = 1;
  previews: Array<ApiOperationRequest> = [];
  runs: Array<ApiOperationRun> = [];
  off = new Set<McpAccessGroup>();
  result: JsonValue = { ok: true, affected: 1 };
  runReply: PondReply | null = null;

  denied = async (group: McpAccessGroup) =>
    this.off.has(group) ? `${group} is off.` : null;
  list = async (): Promise<PondReply> => ({ ok: true, data: CATALOG });
  preview = async (request: ApiOperationRequest): Promise<PondReply> => {
    this.previews.push(request);
    return {
      ok: true,
      data: {
        token: "t1",
        libraryId: "lib1",
        expiresAt: 0,
        count: this.count,
        ...(request.operation === "saves.addLinks" && { unit: "links" }),
        largeSelection: this.count >= 100,
      },
    };
  };
  run = async (request: ApiOperationRun): Promise<PondReply> => {
    this.runs.push(request);
    return this.runReply ?? { ok: true, data: this.result };
  };
}

const ResultSchema = z.object({
  content: z.array(z.object({ text: z.string() })),
  isError: z.boolean().optional(),
});

async function callTool(
  pond: FakePond,
  name: string,
  args: JsonObject,
  asked: Array<string | undefined> = [],
) {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerOperationTools(server, async (library) => {
    asked.push(library);
    return pond;
  });
  const [peer, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  const replies = new Map<number, (result: JsonValue) => void>();
  peer.onmessage = (message) => {
    if ("id" in message && "result" in message) {
      replies.get(Number(message.id))?.(z.json().parse(message.result));
    }
  };
  await peer.start();
  let id = 0;
  const call = (method: string, params: JSONRPCRequest["params"] = {}) => {
    id += 1;
    const current = id;
    return new Promise<JsonValue>((resolve) => {
      replies.set(current, resolve);
      void peer.send({ jsonrpc: "2.0", id: current, method, params });
    });
  };
  await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "0.0.0" },
  });
  await peer.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const result = ResultSchema.parse(
    await call("tools/call", { name, arguments: args }),
  );
  const text = result.content[0]?.text ?? "null";
  return {
    isError: result.isError ?? false,
    body:
      result.isError && !text.startsWith("{")
        ? text
        : z.json().parse(JSON.parse(text)),
  };
}

describe("operation tools", () => {
  it("runs each operation where its Library selector points", async () => {
    const pond = new FakePond();
    const asked: Array<string | undefined> = [];
    await callTool(pond, "list_operations", { library: "lib1" }, asked);
    await callTool(
      pond,
      "run_read_operation",
      { operation: "tags.list", library: "lib1" },
      asked,
    );
    await callTool(
      pond,
      "run_operation",
      { operation: "tags.delete", library: "lib1" },
      asked,
    );
    await callTool(pond, "run_operation", { operation: "tags.delete" }, asked);
    expect(asked).toEqual(["lib1", "lib1", "lib1", undefined]);
    expect(pond.runs).toHaveLength(3);
  });
  it("changes nothing when the app has moved to another Library than the one named", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      library: "B",
    });
    expect(body).toMatchObject({ reason: "library_mismatch" });
    expect(pond.runs).toEqual([]);
  });
  it("lists operations matching every word", async () => {
    const { body } = await callTool(new FakePond(), "list_operations", {
      query: "delete tag",
    });
    expect(body).toEqual({
      operations: [
        { name: "tags.delete", description: "Delete a tag.", access: "review" },
      ],
      total: 1,
      editLibrary: true,
    });
  });

  it("shows the permission and schema before an app tries to save links", async () => {
    const pond = new FakePond();
    pond.off.add("edit");
    const { body } = await callTool(pond, "list_operations", {
      operation: "saves.addLinks",
    });
    expect(body).toMatchObject({
      access: "review",
      editLibrary: false,
      inputSchema: { type: "object" },
    });
  });

  it("counts links in a preview even when several might resolve to the same Save", async () => {
    const pond = new FakePond();
    pond.count = 100;
    const { body } = await callTool(pond, "run_operation", {
      operation: "saves.addLinks",
      arguments: {
        intent: "import",
        urls: Array.from({ length: 100 }, () => "https://example.com"),
      },
    });
    expect(body).toMatchObject({
      outcome: "planned",
      submittedLinkCount: 100,
      userActionRequired: true,
    });
    expect(body).not.toHaveProperty("selectedSaveCount");
    expect(body).not.toHaveProperty("arguments");
    expect(pond.runs).toEqual([]);
  });

  it.each([
    [1, "partial", false],
    [2, "failed", true],
  ] as const)(
    "reports %i failed links without losing individual outcomes",
    async (failed, outcome, isError) => {
      const pond = new FakePond();
      const failure = { outcome: "failed", code: "unsupported" };
      pond.result = {
        failed,
        results: [
          failed === 2
            ? failure
            : { outcome: "created", id: "a", status: "ingesting" },
          failure,
        ],
      };
      const reply = await callTool(pond, "run_operation", {
        operation: "saves.addLinks",
        arguments: {
          intent: "capture",
          urls: ["https://example.com/a", "https://example.com/b"],
        },
      });
      expect(reply.isError).toBe(isError);
      expect(reply.body).toMatchObject({ outcome, result: pond.result });
    },
  );

  it("runs read operations straight away", async () => {
    const pond = new FakePond();
    pond.result = ["a"];
    const { body } = await callTool(pond, "run_read_operation", {
      operation: "tags.list",
    });
    expect(body).toEqual({ outcome: "read", result: ["a"] });
    expect(pond.previews).toEqual([]);
  });

  it("sends edits from the read tool to run_operation", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_read_operation", {
      operation: "tags.delete",
      arguments: { name: "old" },
    });
    expect(body).toMatchObject({
      reason: "edit_operation",
      next: { tool: "run_operation" },
    });
    expect(pond.runs).toEqual([]);
  });

  it("sends reads from run_operation to the read tool", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.list",
    });
    expect(body).toMatchObject({
      reason: "read_operation",
      next: { tool: "run_read_operation" },
    });
    expect(pond.runs).toEqual([]);
  });

  it("applies an undoable edit in one call", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "old" },
    });
    expect(body).toMatchObject({ outcome: "applied" });
    expect(pond.runs).toEqual([
      { operation: "tags.delete", arguments: { name: "old" }, token: "t1" },
    ]);
  });

  it.each(["dry_run", "expected_count"])(
    "stops before editing when a client misspells %s",
    async (key) => {
      const pond = new FakePond();
      const result = await callTool(pond, "run_operation", {
        operation: "tags.delete",
        arguments: { name: "old" },
        [key]: key === "dry_run" ? true : 100,
      });
      expect(pond.runs).toEqual([]);
      expect(result.isError).toBe(true);
    },
  );

  it("previews an undoable edit when asked", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "old" },
      dryRun: true,
    });
    expect(body).toMatchObject({ outcome: "planned", selectedSaveCount: 1 });
    expect(pond.runs).toEqual([]);
  });

  it("returns a count for a large edit even with dryRun false", async () => {
    const pond = new FakePond();
    pond.count = 5000;
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "blue" },
      dryRun: false,
    });
    expect(body).toMatchObject({
      outcome: "planned",
      selectedSaveCount: 5000,
      userActionRequired: true,
      effectsDigest: "t1",
    });
    expect(pond.runs).toEqual([]);
  });

  it("stops on a count mismatch even for a small edit", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "blue" },
      expectedCount: 3,
    });
    expect(body).toMatchObject({
      reason: "count_mismatch",
      selectedSaveCount: 1,
    });
    expect(pond.runs).toEqual([]);
  });

  it("reports a plan that changed since the dry run", async () => {
    const pond = new FakePond();
    pond.runReply = {
      error: "The preview expired or changed.",
      reason: "stale_preview",
    };
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "blue" },
      dryRun: false,
      effectsDigest: "t1",
    });
    expect(body).toMatchObject({ reason: "effects_changed", retryable: false });
  });

  it("forwards the expected count and preview token", async () => {
    const pond = new FakePond();
    const { body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "blue" },
      dryRun: false,
      effectsDigest: "t1",
      expectedCount: 5000,
    });
    expect(body).toMatchObject({ outcome: "applied" });
    expect(pond.runs).toEqual([
      {
        operation: "tags.delete",
        arguments: { name: "blue" },
        token: "t1",
        expectedCount: 5000,
      },
    ]);
  });

  it("refuses changes while Edit Library is off", async () => {
    const pond = new FakePond();
    pond.off.add("edit");
    const { isError, body } = await callTool(pond, "run_operation", {
      operation: "tags.delete",
      arguments: { name: "old" },
      dryRun: false,
      effectsDigest: "t1",
    });
    expect(isError).toBe(true);
    expect(body).toMatchObject({
      error: "edit is off.",
      reason: "edit_library_off",
      userActionRequired: true,
    });
    expect(pond.runs).toEqual([]);
  });

  it("still runs read operations while Edit Library is off", async () => {
    const pond = new FakePond();
    pond.off.add("edit");
    const { isError } = await callTool(pond, "run_read_operation", {
      operation: "tags.list",
    });
    expect(isError).toBe(false);
  });
});
