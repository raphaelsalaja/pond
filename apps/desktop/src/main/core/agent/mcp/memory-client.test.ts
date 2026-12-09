import { describe, expect, it } from "vitest";
import { NativeHostClosed } from "../../../native/client";
import type { MemoryUnit } from "../../memory/format";
import type { RememberInput } from "../../memory/memory-writer";
import { rememberThroughPond } from "./memory-client";
import type { MemoryRoute } from "./memory-client";

const input: RememberInput = {
  libraryId: "library-a",
  kind: "preference",
  body: "Prefers short PR bodies.",
  actor: "mcp:test",
};

const unit: MemoryUnit = {
  id: "unit-1",
  path: "unit-1.md",
  version: 1,
  kind: "preference",
  scope: "global",
  occurredAt: null,
  recordedAt: "2026-12-08T00:00:00.000Z",
  actor: "mcp:test",
  saves: [],
  supersedes: null,
  title: "unit-1",
  body: "Prefers short PR bodies.",
  extra: {},
  managed: true,
};

function routeWith(send: MemoryRoute["send"]) {
  const local: Array<RememberInput> = [];
  const route: MemoryRoute = {
    send,
    local: async (written) => {
      local.push(written);
      return { ok: true, unit };
    },
  };
  return { route, local };
}

describe("rememberThroughPond", () => {
  it("lets the running app write", async () => {
    const sent: Array<unknown> = [];
    const { route, local } = routeWith(async (request) => {
      sent.push(request);
      return { ok: true, data: { ok: true, unit } };
    });
    expect(await rememberThroughPond(input, route)).toEqual({
      ok: true,
      unit,
      via: "pond",
    });
    expect(sent).toEqual([{ type: "memory.remember", input }]);
    expect(local).toEqual([]);
  });

  it("passes on the app's refusal without writing here", async () => {
    const { route, local } = routeWith(async () => ({
      ok: true,
      data: { ok: false, error: "Write Memory is off." },
    }));
    expect(await rememberThroughPond(input, route)).toEqual({
      ok: false,
      error: "Write Memory is off.",
      via: "pond",
    });
    expect(local).toEqual([]);
  });

  it("writes the files itself when Pond is closed", async () => {
    const { route, local } = routeWith(async () => {
      throw new NativeHostClosed("ENOENT");
    });
    expect(await rememberThroughPond(input, route)).toMatchObject({
      ok: true,
      via: "files",
    });
    expect(local).toEqual([input]);
  });

  it("writes the files itself when Pond is too old to take the write", async () => {
    const { route, local } = routeWith(async () => ({
      ok: false,
      error: "invalid",
    }));
    expect(await rememberThroughPond(input, route)).toMatchObject({
      ok: true,
      via: "files",
    });
    expect(local).toEqual([input]);
  });

  it("doesn't write beside a Pond that stopped answering", async () => {
    const { route, local } = routeWith(async () => {
      throw new Error("Pond didn't answer in time.");
    });
    expect(await rememberThroughPond(input, route)).toEqual({
      ok: false,
      error: "Pond didn't answer. Try again in a moment.",
    });
    expect(local).toEqual([]);
  });
});
