import { describe, expect, it } from "vitest";
import { createSyncConfigStore } from "./config";
import type { LibrarySyncConfig } from "./config";

function memorySecrets() {
  const secrets = new Map<string, string>();
  return {
    secrets,
    getSecret: async (account: string) => secrets.get(account) ?? null,
    setSecret: async (account: string, plain: string) => {
      secrets.set(account, plain);
    },
    deleteSecret: async (account: string) => {
      secrets.delete(account);
    },
  };
}

const config: LibrarySyncConfig = {
  bucket: {
    endpoint: "https://account.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "pond",
    accessKeyId: "key",
    secretAccessKey: "secret",
  },
  root: "/Users/ada/Pond/My Pond.pond",
  libraryKey: Buffer.alloc(32, 1).toString("base64"),
  paused: false,
};

describe("sync config store", () => {
  it("keeps one entry per Library", async () => {
    const memory = memorySecrets();
    const store = createSyncConfigStore(memory);
    await store.write("one", config);
    expect(await store.read("one")).toEqual(config);
    expect(await store.read("two")).toBeNull();
    expect([...memory.secrets.keys()]).toEqual(["library-sync:one"]);
    await store.forget("one");
    expect(await store.read("one")).toBeNull();
  });

  it("reads a damaged entry as no config", async () => {
    const memory = memorySecrets();
    memory.secrets.set("library-sync:one", "{not json");
    memory.secrets.set("library-sync:two", '{"root":"/x"}');
    const store = createSyncConfigStore(memory);
    expect(await store.read("one")).toBeNull();
    expect(await store.read("two")).toBeNull();
  });
});
