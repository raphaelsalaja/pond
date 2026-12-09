import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKeychain } from "../keychain";
import type { KeychainPort } from "../keychain";
import { RemoteLibraryError } from "./client";
import type { RemoteLibraryClient, RemoteLibraryClientOptions } from "./client";
import { createServerStore } from "./connection";
import { createRemoteSession, linkToSave } from "./session";

const TOKEN = "server-token-0123456789abcdef0123456789";

let userData = "";

function keychainPort(): KeychainPort {
  return {
    platform: "darwin",
    userDataPath: () => userData,
    encryptionAvailable: () => true,
    protect: (value) =>
      Buffer.from(`sealed:${Buffer.from(value).toString("base64")}`),
    unprotect: (value) =>
      Buffer.from(
        value.toString().slice("sealed:".length),
        "base64",
      ).toString(),
  };
}

/** A server that answers only to `TOKEN`, and only while `online`. */
function fakeServer() {
  const enqueued: Array<string> = [];
  const server = { online: true, enqueued };
  const createClient = (
    options: RemoteLibraryClientOptions,
  ): RemoteLibraryClient => {
    const reach = async () => {
      if (!server.online) {
        throw new RemoteLibraryError("Pond couldn't reach it.", "unreachable");
      }
      if (options.token !== TOKEN) {
        throw new RemoteLibraryError("Wrong token.", "token", "unauthorized");
      }
    };
    return {
      async info() {
        await reach();
        return {
          address: options.address,
          libraryName: "Studio",
          libraryId: "lib-1",
          version: "1.0.0",
          saveCount: 3,
        };
      },
      async list() {
        await reach();
        return { saves: [], hasMore: false };
      },
      async search() {
        await reach();
        return { saves: [], hasMore: false };
      },
      async text(id) {
        await reach();
        return {
          id,
          title: null,
          description: "",
          note: "",
          caption: "",
          ocr: "",
          transcript: "",
        };
      },
      async thumbnail() {
        await reach();
        return { type: "image/webp", bytes: new Uint8Array([1, 2, 3]) };
      },
      async enqueue(url) {
        await reach();
        enqueued.push(url);
        return { id: "save-new", created: true };
      },
    };
  };
  return { server, createClient };
}

describe("remote Library session", () => {
  let keychain: ReturnType<typeof createKeychain>;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-remote-session-"));
    keychain = createKeychain(keychainPort());
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  const session = (
    createClient: ReturnType<typeof fakeServer>["createClient"],
  ) =>
    createRemoteSession({ store: createServerStore(keychain), createClient });

  it("connects, keeps the token in the keychain and reconnects on the next launch", async () => {
    const { createClient } = fakeServer();
    const first = session(createClient);
    expect(await first.state()).toEqual({ status: "disconnected" });

    const connected = await first.connect({
      address: "100.64.0.2",
      token: TOKEN,
    });
    expect(connected).toMatchObject({
      ok: true,
      server: { address: "http://100.64.0.2:41620", libraryName: "Studio" },
    });
    const secrets = await readFile(join(userData, "secrets.json"), "utf8");
    expect(secrets).toContain("so.pond.desktop:remote-server");
    expect(secrets).not.toContain(TOKEN);

    const relaunched = session(createClient);
    expect(await relaunched.state()).toMatchObject({
      status: "connected",
      server: { address: "http://100.64.0.2:41620" },
    });
  });

  it("remembers nothing when the server refuses the token", async () => {
    const { createClient } = fakeServer();
    const remote = session(createClient);
    expect(
      await remote.connect({ address: "100.64.0.2", token: "wrong" }),
    ).toEqual({ ok: false, error: "Wrong token." });
    expect(await keychain.getSecret("remote-server")).toBeNull();
    expect(await remote.list(0)).toEqual({
      ok: false,
      error: "Connect to a server first.",
    });
  });

  it("offers to retry or forget a remembered server that doesn't answer", async () => {
    const { server, createClient } = fakeServer();
    await session(createClient).connect({ address: "pond.lan", token: TOKEN });
    server.online = false;

    const remote = session(createClient);
    expect(await remote.state()).toEqual({
      status: "unreachable",
      address: "http://pond.lan:41620",
      message: "Pond couldn't reach it.",
    });
    server.online = true;
    expect(await remote.state()).toMatchObject({ status: "connected" });

    await remote.disconnect();
    expect(await remote.state()).toEqual({ status: "disconnected" });
    expect(await keychain.getSecret("remote-server")).toBeNull();
  });

  it("saves web links to the server and hands thumbnails over as data URLs", async () => {
    const { server, createClient } = fakeServer();
    const remote = session(createClient);
    await remote.connect({ address: "pond.lan", token: TOKEN });

    expect(await remote.save("example.com/post")).toEqual({
      ok: true,
      id: "save-new",
      created: true,
    });
    expect(server.enqueued).toEqual(["https://example.com/post"]);
    expect(await remote.save("javascript:alert(1)")).toMatchObject({
      ok: false,
    });
    expect(await remote.thumbnail("save-new")).toBe(
      "data:image/webp;base64,AQID",
    );
  });
});

describe("linkToSave", () => {
  it("reads a bare link as https and refuses other schemes", () => {
    expect(linkToSave(" example.com/a ")).toBe("https://example.com/a");
    expect(linkToSave("http://example.com")).toBe("http://example.com/");
    expect(linkToSave("file:///etc/passwd")).toBeNull();
    expect(linkToSave("not a link")).toBeNull();
  });
});
