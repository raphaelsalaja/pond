import {
  InMemoryTransport,
  isJSONRPCResultResponse,
} from "@modelcontextprotocol/server";
import type {
  JSONRPCRequest,
  JSONRPCResultResponse,
} from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MCP_APP_MIME_TYPE, SAVES_VIEW_URI } from "./saves-view";
import { createPondServer, loadPondSkills } from "./server";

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
        tool.name === "run_operation",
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
