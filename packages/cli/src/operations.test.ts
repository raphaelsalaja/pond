import { PondApi } from "pond-api";
import type { JsonValue } from "pond-api";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { confirmation, runOperation } from "./operations";

const OPEN = "open-library";
const CLOSED = "closed-library";

const Body = z.object({
  operation: z.string(),
  libraryId: z.string().optional(),
  token: z.string().optional(),
});

interface Call {
  path: string;
  libraryId?: string;
  token?: string;
}

function reply(data: JsonValue, status = 200) {
  return Response.json(
    status === 200
      ? { status: "success", data }
      : { status: "error", error: data },
    { status },
  );
}

/**
 * A Pond that answers the operation routes over `fetch`. One from before `--library`
 * drops the id and answers for the open Library; a current one runs where it is told,
 * or refuses with `refusal`.
 */
function pond(options: { old?: boolean; refusal?: [number, string, string] }) {
  const calls: Array<Call> = [];
  const api = new PondApi({
    token: "test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname.replace("/api/v2", "");
      if (path === "/operations") {
        return reply([
          {
            name: "saves.bulkEdit",
            description: "",
            access: "review",
            inputSchema: {},
          },
          {
            name: "tags.list",
            description: "",
            access: "read",
            inputSchema: {},
          },
        ]);
      }
      if (path === "/library/recent") {
        return reply([
          {
            id: CLOSED,
            path: "/tmp/Archive.pond",
            name: "Archive",
            active: false,
            available: true,
            lastOpened: 0,
            icon: null,
            accent: null,
          },
        ]);
      }
      const body = Body.parse(JSON.parse(String(init?.body)));
      const libraryId = options.old ? undefined : body.libraryId;
      calls.push({ path, libraryId, token: body.token });
      if (options.refusal && libraryId) {
        const [status, code, message] = options.refusal;
        return reply({ code, message }, status);
      }
      if (path === "/operations/preview") {
        return reply({
          token: "preview-token",
          operation: body.operation,
          libraryId: libraryId ?? OPEN,
          expiresAt: 0,
        });
      }
      return reply({ changed: 1, libraryId: libraryId ?? OPEN });
    },
  });
  return { api, calls };
}

const edit = { ids: ["a"], operation: { kind: "rating", rating: 3 } };

describe("runOperation with --library", () => {
  it("names the Library to both the preview and the run", async () => {
    const { api, calls } = pond({});
    expect(
      await runOperation(api, "saves.bulkEdit", edit, {
        yes: true,
        library: CLOSED,
      }),
    ).toEqual({ changed: 1, libraryId: CLOSED });
    expect(calls).toEqual([
      { path: "/operations/preview", libraryId: CLOSED, token: undefined },
      { path: "/operations/run", libraryId: CLOSED, token: "preview-token" },
    ]);
  });

  it("names it for a read too, after checking where the read would run", async () => {
    const { api, calls } = pond({});
    await runOperation(api, "tags.list", {}, { library: CLOSED });
    expect(calls.map((call) => [call.path, call.libraryId])).toEqual([
      ["/operations/preview", CLOSED],
      ["/operations/run", CLOSED],
    ]);
  });

  it("leaves the open Library alone when nothing names another", async () => {
    const { api, calls } = pond({});
    await runOperation(api, "saves.bulkEdit", edit, { yes: true });
    expect(calls.map((call) => call.libraryId)).toEqual([undefined, undefined]);
  });

  it("changes nothing on a Pond that would edit the open Library instead", async () => {
    const { api, calls } = pond({ old: true });
    await expect(
      runOperation(api, "saves.bulkEdit", edit, { yes: true, library: CLOSED }),
    ).rejects.toThrow(/Nothing was changed. Update Pond/);
    await expect(
      runOperation(api, "saves.bulkEdit", edit, {
        dryRun: true,
        library: CLOSED,
      }),
    ).rejects.toThrow(/Update Pond/);
    await expect(
      runOperation(api, "tags.list", {}, { library: CLOSED }),
    ).rejects.toThrow(/Update Pond/);
    expect(calls.map((call) => call.path)).toEqual([
      "/operations/preview",
      "/operations/preview",
      "/operations/preview",
    ]);
  });

  it.each([
    [404, "library_not_found", "No Library in Pond has this id."],
    [403, "forbidden", "Edit Library is off for this Library."],
    [409, "library_held", "A Pond server has this Library open and keeps it."],
  ] as const)(
    "stops at the preview on %i %s, before asking anyone",
    async (status, code, message) => {
      const { api, calls } = pond({ refusal: [status, code, message] });
      let asked = false;
      await expect(
        runOperation(api, "saves.bulkEdit", edit, {
          library: CLOSED,
          confirm: async () => {
            asked = true;
            return true;
          },
        }),
      ).rejects.toThrow(message);
      expect(asked).toBe(false);
      expect(calls.map((call) => call.path)).toEqual(["/operations/preview"]);
    },
  );

  it("asks with the Library's name, and runs only on a yes", async () => {
    const { api, calls } = pond({});
    const asked: Array<string> = [];
    await expect(
      runOperation(api, "saves.bulkEdit", edit, {
        library: CLOSED,
        confirm: async (message) => {
          asked.push(message);
          return false;
        },
      }),
    ).rejects.toThrow(/Confirmation required/);
    expect(asked).toEqual([
      `Apply saves.bulkEdit in the Library "Archive" (${CLOSED})?`,
    ]);
    expect(calls.map((call) => call.path)).toEqual(["/operations/preview"]);
  });
});

describe("confirmation", () => {
  it("names a permanent delete, whichever way the operation is written", () => {
    expect(
      confirmation("saves.bulkEdit", { ids: ["a", "b"], operation: "purge" }),
    ).toBe("Permanently delete 2 Saves? This can't be undone.");
    expect(
      confirmation(
        "saves.bulkEdit",
        { ids: ["a"], operation: { kind: "purge" } },
        '"Archive" (x)',
      ),
    ).toBe(
      'Permanently delete 1 Save in the Library "Archive" (x)? This can\'t be undone.',
    );
  });

  it("keeps the plain question for everything else", () => {
    expect(confirmation("tags.rename", { from: "a", to: "b" })).toBe(
      "Apply tags.rename?",
    );
  });
});
