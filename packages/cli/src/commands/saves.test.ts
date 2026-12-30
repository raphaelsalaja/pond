import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import type { JsonValue } from "pond-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createProgram } from "../index";

const AddressSchema = z.object({ port: z.number() });
const Sent = z.object({
  operation: z.string(),
  arguments: z.json(),
  token: z.string().optional(),
});

function reply(response: ServerResponse, data: JsonValue): void {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ status: "success", data }));
}

/** A Pond that replies to what an operation command asks, and keeps what it was sent. */
describe("pond saves trash, restore and purge", () => {
  let server: Server;
  let baseUrl = "";
  let sent: Array<{ path: string; body: z.infer<typeof Sent> }> = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Array<Buffer> = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const path = (request.url ?? "").replace("/api/v2", "");
        if (path === "/app/info") return reply(response, {});
        if (path === "/operations") {
          return reply(response, [
            {
              name: "saves.bulkEdit",
              description: "",
              access: "review",
              inputSchema: {},
            },
          ]);
        }
        const body = Sent.parse(JSON.parse(Buffer.concat(chunks).toString()));
        sent.push({ path, body });
        if (path === "/operations/preview") {
          return reply(response, {
            token: "preview-token",
            operation: body.operation,
            libraryId: "open-library",
            expiresAt: 0,
          });
        }
        return reply(response, { changed: 1 });
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = AddressSchema.parse(server.address());
    baseUrl = `http://127.0.0.1:${address.port}/api/v2`;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );

  async function pond(...args: Array<string>) {
    sent = [];
    await createProgram().parseAsync([
      "node",
      "pond",
      "--base-url",
      baseUrl,
      "--token",
      "test",
      "--quiet",
      ...args,
    ]);
    return sent;
  }

  /** The app reads `operation` as `{ kind }`, and calls a restore `untrash`: see `BulkEditSchema`. */
  it.each([
    ["trash", "trash"],
    ["restore", "untrash"],
    ["purge", "purge"],
  ])("sends %s as the edit Pond accepts", async (command, kind) => {
    const edit = { ids: ["save-1"], operation: { kind } };
    expect(await pond("saves", command, "save-1", "--yes")).toEqual([
      {
        path: "/operations/preview",
        body: { operation: "saves.bulkEdit", arguments: edit },
      },
      {
        path: "/operations/run",
        body: {
          operation: "saves.bulkEdit",
          arguments: edit,
          token: "preview-token",
        },
      },
    ]);
  });

  it("changes nothing on --dry-run", async () => {
    const calls = await pond("saves", "purge", "save-1", "--dry-run");
    expect(calls.map((call) => call.path)).toEqual(["/operations/preview"]);
  });
});
