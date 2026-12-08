import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonValue } from "@pond/schema/json";
import { afterEach, describe, expect, it } from "vitest";
import { NativeHostClosed, requestNative } from "./client";
import { startNativeServer, stopNativeServer } from "./server";

let dir = "";

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = "";
});

async function socketPath(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), "pond-native-client-"));
  return join(dir, "native.sock");
}

describe.skipIf(process.platform === "win32")("requestNative", () => {
  it("returns the running app's reply", async () => {
    const path = await socketPath();
    const received: Array<JsonValue> = [];
    const dispatch = async (request: JsonValue) => {
      received.push(request);
      return { ok: true as const, data: null };
    };
    const server = await startNativeServer({ path, dispatch });
    try {
      const target = { kind: "save", id: "s1" } as const;
      await expect(
        requestNative(path, { type: "app.navigate", target }, 2000),
      ).resolves.toEqual({ ok: true, data: null });
      expect(received).toEqual([{ type: "app.navigate", target }]);
    } finally {
      await stopNativeServer(server);
    }
  });

  it("reports a closed Pond when nothing listens", async () => {
    await expect(
      requestNative(await socketPath(), { type: "hello" }, 2000),
    ).rejects.toBeInstanceOf(NativeHostClosed);
  });

  it.skipIf(process.getuid?.() === 0)(
    "surfaces socket permission errors instead of treating Pond as closed",
    async () => {
      const path = await socketPath();
      const server = await startNativeServer({
        path,
        dispatch: async () => ({ ok: true as const, data: null }),
      });
      try {
        await chmod(path, 0o000);
        let caught: unknown;
        try {
          await requestNative(path, { type: "hello" }, 2000);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught).not.toBeInstanceOf(NativeHostClosed);
        expect(caught).toMatchObject({ code: "EACCES" });
      } finally {
        await chmod(path, 0o600).catch(() => {});
        await stopNativeServer(server);
      }
    },
  );
});
