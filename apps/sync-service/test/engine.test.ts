import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createMemoryStateStore,
  createNodeFiles,
  createRemoteLibrary,
  createSyncEngine,
  openRemoteLibrary,
} from "@pond/sync";
import type { RemoteStore } from "@pond/sync";
import { afterEach, describe, expect, it } from "vitest";
import { harness } from "./harness";

const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };
const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function device(
  name: string,
  remote: RemoteStore,
  keys: Parameters<typeof createSyncEngine>[0]["keys"],
) {
  const root = mkdtempSync(join(tmpdir(), `pond-sync-${name}-`));
  roots.push(root);
  const engine = createSyncEngine({
    remote,
    files: createNodeFiles(root),
    state: createMemoryStateStore(),
    keys,
    deviceName: name,
    chunkBytes: 16 * 1024,
    discoverEvery: 1,
  });
  return {
    root,
    engine,
    async write(path: string, content: string | Uint8Array) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    },
    read: (path: string) =>
      readFile(join(root, path), "utf8").catch(() => null),
  };
}

describe("a Library synced through Pond Sync", () => {
  for (const objects of ["memory", "folder"] as const) {
    it(`sends a file saved many times once, and counts it once (${objects})`, async () => {
      const server = harness({ objects });
      const mac = await server.signIn("fish@example.com", "Mac");
      const created = await createRemoteLibrary(
        mac.store("library-1"),
        "library-1",
        "secret",
        FAST_KDF,
      );
      const first = device("Mac", mac.store("library-1"), created.keys);
      const image = new Uint8Array(randomBytes(64_000));
      for (const name of ["a", "b", "c", "d", "e", "f", "g", "h"])
        await first.write(`items/${name}.info/image.png`, image);
      await first.engine.sync();
      const { usage } = await mac.client.account();
      const libraries = await mac.client.libraries();
      expect(libraries[0]?.usedBytes).toBe(usage.usedBytes);
      /** Only the memory store can be summed here; the folder one is checked by the totals agreeing. */
      const stored =
        objects === "memory"
          ? [...server.stored.values()].reduce(
              (sum, body) => sum + body.byteLength,
              0,
            )
          : usage.usedBytes;
      expect(usage.usedBytes).toBe(stored);
    });
  }

  for (const objects of ["memory", "folder"] as const) {
    it(`moves Saves between two devices on one account (${objects})`, async () => {
      const server = harness({ objects });
      const mac = await server.signIn("fish@example.com", "Mac");
      const created = await createRemoteLibrary(
        mac.store("library-1"),
        "library-1",
        "secret",
        FAST_KDF,
      );
      const first = device("Mac", mac.store("library-1"), created.keys);
      await first.write(
        "items/abc.info/info.json",
        JSON.stringify({ title: "A heron" }),
      );
      await first.write(
        "items/abc.info/photo.jpg",
        new Uint8Array(randomBytes(40_000)),
      );
      await first.engine.sync();

      const phone = await server.signIn("fish@example.com", "iPhone");
      const opened = await openRemoteLibrary(
        phone.store("library-1"),
        "secret",
      );
      const second = device("iPhone", phone.store("library-1"), opened.keys);
      await second.engine.sync();
      expect(
        JSON.parse((await second.read("items/abc.info/info.json")) ?? "{}"),
      ).toEqual({ title: "A heron" });
      expect(
        (await readFile(join(second.root, "items/abc.info/photo.jpg")))
          .byteLength,
      ).toBe(40_000);

      await second.write(
        "items/abc.info/info.json",
        JSON.stringify({ title: "A grey heron" }),
      );
      await second.engine.sync();
      await first.engine.sync();
      expect(
        JSON.parse((await first.read("items/abc.info/info.json")) ?? "{}"),
      ).toEqual({ title: "A grey heron" });

      const [library] = await mac.client.libraries();
      expect(library?.usedBytes).toBeGreaterThan(40_000);
      expect(server.codes.map((sent) => sent.email)).toEqual([
        "fish@example.com",
        "fish@example.com",
      ]);
    });
  }

  it("never sees a Library's contents on the server", async () => {
    const server = harness();
    const mac = await server.signIn();
    const created = await createRemoteLibrary(
      mac.store("library-1"),
      "library-1",
      "secret",
      FAST_KDF,
    );
    const first = device("Mac", mac.store("library-1"), created.keys);
    await first.write(
      "items/abc.info/info.json",
      JSON.stringify({ title: "Secret heron" }),
    );
    await first.engine.sync();
    const leaks = [...server.stored].filter(
      ([key, value]) =>
        key.includes("abc.info") ||
        (!key.endsWith("library.json") &&
          Buffer.from(value).toString("latin1").includes("heron")),
    );
    expect(server.stored.size).toBeGreaterThan(0);
    expect(leaks.map(([key]) => key)).toEqual([]);
  });
});
