import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostName, isAllowedHost } from "./http/remote-guard";
import {
  DEFAULT_SERVER_PORT,
  fetchingLine,
  parseServerArgs,
  resolveServerToken,
  SERVER_TOKEN_ENV,
} from "./server-mode";

function fetches(argv: Array<string>): boolean | null {
  const parsed = parseServerArgs(argv);
  return parsed?.ok ? parsed.options.fetch : null;
}

describe("parseServerArgs", () => {
  it("ignores a launch without --server", () => {
    expect(parseServerArgs(["Pond", "--hidden"])).toBeNull();
  });

  it("listens on loopback by default", () => {
    expect(parseServerArgs(["Pond", "--server"], "/home/me")).toEqual({
      ok: true,
      options: {
        library: null,
        host: "127.0.0.1",
        port: DEFAULT_SERVER_PORT,
        allowedHosts: [],
        allowedOrigins: [],
        fetch: true,
      },
    });
  });

  it("reads each flag in both spellings and resolves the Library path", () => {
    expect(
      parseServerArgs(
        [
          "Pond",
          "--server",
          "--library",
          "Pond/My Pond.pond",
          "--host=100.64.0.2",
          "--port",
          "8080",
          "--allow-host",
          "pond.example.com",
          "--allow-origin=https://app.example.com",
        ],
        "/home/me",
      ),
    ).toEqual({
      ok: true,
      options: {
        library: resolve("/home/me", "Pond/My Pond.pond"),
        host: "100.64.0.2",
        port: 8080,
        allowedHosts: ["100.64.0.2", "pond.example.com"],
        allowedOrigins: ["https://app.example.com"],
        fetch: true,
      },
    });
  });

  it("fetches on a schedule unless started with --no-fetch", () => {
    expect(fetches(["Pond", "--server"])).toBe(true);
    expect(fetches(["Pond", "--server", "--no-fetch"])).toBe(false);
    expect(fetches(["Pond", "--server", "--no-fetch", "--port", "8080"])).toBe(
      false,
    );
  });

  it("needs --allow-host before listening on every address", () => {
    expect(parseServerArgs(["Pond", "--server", "--host", "0.0.0.0"])).toEqual(
      expect.objectContaining({ ok: false }),
    );
    expect(
      parseServerArgs([
        "Pond",
        "--server",
        "--host",
        "0.0.0.0",
        "--allow-host",
        "pond.example.com",
      ]),
    ).toEqual(
      expect.objectContaining({
        ok: true,
        options: expect.objectContaining({
          allowedHosts: ["pond.example.com"],
        }),
      }),
    );
  });

  it("rejects bad values and mixing with --mcp", () => {
    for (const argv of [
      ["--server", "--port", "0"],
      ["--server", "--port", "http"],
      ["--server", "--library"],
      ["--server", "--host", "--port", "1"],
      ["--server", "--mcp"],
    ]) {
      expect(parseServerArgs(argv)).toEqual(
        expect.objectContaining({ ok: false }),
      );
    }
  });
});

describe("Host check", () => {
  it("compares names without ports or brackets", () => {
    expect(hostName("Pond.Example.com:443")).toBe("pond.example.com");
    expect(hostName("[::1]:41620")).toBe("::1");
    expect(hostName("fe80::1")).toBe("fe80::1");
  });

  it("allows loopback names and the names it was given", () => {
    expect(isAllowedHost("127.0.0.1:41620", [])).toBe(true);
    expect(isAllowedHost("localhost", [])).toBe(true);
    expect(isAllowedHost("pond.example.com", ["pond.example.com"])).toBe(true);
    expect(isAllowedHost("attacker.example", ["pond.example.com"])).toBe(false);
    expect(isAllowedHost(undefined, [])).toBe(false);
  });
});

describe("resolveServerToken", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-server-token-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates a token, then reuses it", async () => {
    const file = join(dir, "server-token");
    const created = await resolveServerToken({}, file);
    expect(created).toEqual({ token: expect.any(String), source: "created" });
    const token = "token" in created ? created.token : "";
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(readFileSync(file, "utf8").trim()).toBe(token);
    expect(await resolveServerToken({}, file)).toEqual({
      token,
      source: "file",
    });
  });

  it.skipIf(process.platform === "win32")(
    "keeps the token file readable only by its user",
    async () => {
      const file = join(dir, "server-token");
      await resolveServerToken({}, file);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    },
  );

  it("prefers the environment and refuses short tokens", async () => {
    const file = join(dir, "server-token");
    const long = "x".repeat(40);
    expect(
      await resolveServerToken({ [SERVER_TOKEN_ENV]: long }, file),
    ).toEqual({ token: long, source: "env" });
    expect(
      await resolveServerToken({ [SERVER_TOKEN_ENV]: "short" }, file),
    ).toEqual({ error: expect.any(String) });
    writeFileSync(file, "short\n");
    expect(await resolveServerToken({}, file)).toEqual({
      error: expect.any(String),
    });
  });
});

describe("fetchingLine", () => {
  const on = { fetch: true, fetchOnThisDevice: true, scheduled: true };

  it("says scheduled fetching is on when nothing turns it off", () => {
    expect(fetchingLine(on)).toBe("Scheduled fetching: on");
  });

  it("names what turned scheduled fetching off, the flag first", () => {
    expect(
      fetchingLine({
        fetch: false,
        fetchOnThisDevice: false,
        scheduled: false,
      }),
    ).toBe("Scheduled fetching: off (--no-fetch)");
    expect(fetchingLine({ ...on, fetchOnThisDevice: false })).toBe(
      "Scheduled fetching: off on this computer",
    );
    expect(fetchingLine({ ...on, scheduled: false })).toBe(
      "Scheduled fetching: off in this Library's schedule",
    );
  });
});
