import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createWindowsUserSidResolver,
  nativeSocketPath,
  parseWindowsUserSid,
  queuedSavesPath,
  safariQueuedSavesPath,
  safariSocketPath,
  WINDOWS_SID_LOOKUP_TIMEOUT_MS,
  windowsNativePipePath,
} from "./paths";

const sid = async () => "S-1-5-21-10-20-30-1001";

describe("nativeSocketPath", () => {
  it("uses the host contract's named pipe on Windows", async () => {
    await expect(
      nativeSocketPath("win32", async () => "S-1-5-21-10-20-30-1001"),
    ).resolves.toBe(
      String.raw`\\.\pipe\pond-native-host-S-1-5-21-10-20-30-1001`,
    );
  });

  it("keeps a sandbox off the installed app's Windows pipe", async () => {
    const real = await nativeSocketPath("win32", sid, undefined);
    const sandbox = await nativeSocketPath(
      "win32",
      sid,
      String.raw`C:\Temp\sandbox-a`,
    );
    expect(sandbox).not.toBe(real);
    expect(sandbox.startsWith(`${real}-sandbox-`)).toBe(true);
    await expect(
      nativeSocketPath("win32", sid, String.raw`C:\Temp\sandbox-b`),
    ).resolves.not.toBe(sandbox);
    await expect(
      nativeSocketPath("win32", sid, String.raw`C:\Temp\sandbox-a`),
    ).resolves.toBe(sandbox);
  });

  it("parses the SID from whoami CSV output", () => {
    expect(
      parseWindowsUserSid('"DESKTOP\\Person","S-1-5-21-10-20-30-1001"\r\n'),
    ).toBe("S-1-5-21-10-20-30-1001");
    expect(() =>
      parseWindowsUserSid(String.raw`"DESKTOP\Person","not-a-sid"`),
    ).toThrow("current Windows user SID");
  });

  it("isolates native pipes by Windows user SID", () => {
    expect(windowsNativePipePath("S-1-5-21-1-1001")).not.toBe(
      windowsNativePipePath("S-1-5-21-1-1002"),
    );
    expect(() => windowsNativePipePath("person")).toThrow(
      "Invalid Windows user SID",
    );
  });

  it("deduplicates concurrent SID lookups and caches successful results", async () => {
    const gate = Promise.withResolvers<string>();
    let loads = 0;
    const load = () => {
      loads += 1;
      return gate.promise;
    };
    const resolveSid = createWindowsUserSidResolver(load);
    const first = nativeSocketPath("win32", resolveSid);
    const second = nativeSocketPath("win32", resolveSid);
    expect(loads).toBe(1);
    gate.resolve("S-1-5-21-10-20-30-1001");
    await expect(Promise.all([first, second])).resolves.toEqual([
      String.raw`\\.\pipe\pond-native-host-S-1-5-21-10-20-30-1001`,
      String.raw`\\.\pipe\pond-native-host-S-1-5-21-10-20-30-1001`,
    ]);
    await expect(nativeSocketPath("win32", resolveSid)).resolves.toBe(
      String.raw`\\.\pipe\pond-native-host-S-1-5-21-10-20-30-1001`,
    );
    expect(loads).toBe(1);
  });

  it("clears a timed-out in-flight lookup so a retry can recover", async () => {
    const timedOut = Promise.withResolvers<string>();
    const answers = [
      timedOut.promise,
      Promise.resolve("S-1-5-21-10-20-30-1001"),
    ];
    let loads = 0;
    const load = () => {
      const answer = answers[loads];
      loads += 1;
      if (!answer) {
        throw new Error("unexpected SID lookup");
      }
      return answer;
    };
    const resolveSid = createWindowsUserSidResolver(load);
    const first = resolveSid();
    const second = resolveSid();
    expect(loads).toBe(1);
    timedOut.reject(new Error("whoami timed out"));
    await expect(first).rejects.toThrow("whoami timed out");
    await expect(second).rejects.toThrow("whoami timed out");
    await expect(resolveSid()).resolves.toBe("S-1-5-21-10-20-30-1001");
    expect(loads).toBe(2);
  });

  it("bounds the operating-system SID lookup", () => {
    expect(WINDOWS_SID_LOOKUP_TIMEOUT_MS).toBeGreaterThan(0);
    expect(WINDOWS_SID_LOOKUP_TIMEOUT_MS).toBeLessThanOrEqual(5000);
  });

  it("keeps the macOS Application Support socket", async () => {
    await expect(
      nativeSocketPath("darwin", undefined, undefined, {}, "/Users/test"),
    ).resolves.toBe("/Users/test/Library/Application Support/Pond/native.sock");
  });

  it("prefers the XDG runtime directory on Linux", async () => {
    await expect(
      nativeSocketPath(
        "linux",
        undefined,
        undefined,
        { XDG_RUNTIME_DIR: "/run/user/1000", XDG_CONFIG_HOME: "/mnt/config" },
        "/home/test",
      ),
    ).resolves.toBe("/run/user/1000/pond/native.sock");
  });

  it("finds a running Linux runtime socket when XDG_RUNTIME_DIR is stripped from env", async () => {
    await expect(
      nativeSocketPath(
        "linux",
        undefined,
        undefined,
        { XDG_CONFIG_HOME: "/mnt/config" },
        "/home/test",
        1000,
        (path) => path === "/run/user/1000/pond/native.sock",
      ),
    ).resolves.toBe("/run/user/1000/pond/native.sock");
  });

  it("falls back to the XDG config root and then the home directory on Linux", async () => {
    await expect(
      nativeSocketPath(
        "linux",
        undefined,
        undefined,
        { XDG_CONFIG_HOME: "/mnt/config" },
        "/home/test",
        1000,
        () => false,
      ),
    ).resolves.toBe("/mnt/config/pond/native.sock");
    await expect(
      nativeSocketPath(
        "linux",
        undefined,
        undefined,
        {},
        "/home/test",
        null,
        () => false,
      ),
    ).resolves.toBe("/home/test/.config/pond/native.sock");
  });

  it("keeps a Linux sandbox off the installed app's socket", async () => {
    await expect(
      nativeSocketPath(
        "linux",
        undefined,
        "/tmp/pond-sandbox",
        { XDG_RUNTIME_DIR: "/run/user/1000" },
        "/home/test",
      ),
    ).resolves.toBe("/tmp/pond-sandbox/native.sock");
  });
});

describe("safariSocketPath", () => {
  it("binds inside the App Group container the Safari extension shares", () => {
    expect(safariSocketPath("/Users/koi")).toBe(
      "/Users/koi/Library/Group Containers/7VFLYD5292.so.pond/native.sock",
    );
  });

  it("fits a Unix socket address for a typical home folder", () => {
    expect(
      safariSocketPath("/Users/someone-with-a-long-name").length,
    ).toBeLessThan(104);
  });
});

describe("queuedSavesPath", () => {
  it("sits beside the socket on macOS", () => {
    expect(queuedSavesPath("darwin", undefined, {}, "/Users/ada")).toBe(
      "/Users/ada/Library/Application Support/Pond/queued-saves",
    );
  });

  it("stays out of the Linux runtime directory, which sign-out empties", () => {
    expect(
      queuedSavesPath(
        "linux",
        undefined,
        { XDG_RUNTIME_DIR: "/run/user/1000" },
        "/home/ada",
      ),
    ).toBe("/home/ada/.config/pond/queued-saves");
    expect(
      queuedSavesPath(
        "linux",
        undefined,
        { XDG_CONFIG_HOME: "/home/ada/cfg" },
        "/home/ada",
      ),
    ).toBe("/home/ada/cfg/pond/queued-saves");
  });

  it("uses the roaming app data folder on Windows", () => {
    expect(
      queuedSavesPath(
        "win32",
        undefined,
        { APPDATA: String.raw`C:\Users\ada\AppData\Roaming` },
        String.raw`C:\Users\ada`,
      ),
    ).toBe(String.raw`C:\Users\ada\AppData\Roaming\Pond\queued-saves`);
  });

  it("keeps Safari's queue in the App Group container its handler can reach", () => {
    expect(safariQueuedSavesPath("/Users/ada")).toBe(
      "/Users/ada/Library/Group Containers/7VFLYD5292.so.pond/queued-saves",
    );
  });

  it("keeps a sandbox off the installed app's queue", () => {
    expect(queuedSavesPath("darwin", "/tmp/sandbox-a", {}, "/Users/ada")).toBe(
      join("/tmp/sandbox-a", "queued-saves"),
    );
  });
});
