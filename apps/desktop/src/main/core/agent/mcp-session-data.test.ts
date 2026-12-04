import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMcpSessionData } from "./mcp-session-data";

describe("createMcpSessionData", () => {
  let userData: string;
  let appSessionData: string;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), "pond-mcp-session-"));
    appSessionData = join(userData, "chromium");
    await mkdir(appSessionData);
  });

  afterEach(() => rm(userData, { recursive: true, force: true }));

  function create(pid: number, alive: Array<number> = []) {
    return createMcpSessionData({
      userData,
      appSessionData,
      pid,
      isAlive: (other) => alive.includes(other),
    });
  }

  it("gives each running process its own directory outside the app's profile", async () => {
    const first = create(101);
    const second = create(102, [101]);

    expect(first.path).not.toBe(second.path);
    expect(existsSync(first.path)).toBe(true);
    expect(existsSync(second.path)).toBe(true);
    expect(await readdir(appSessionData)).toEqual([]);
  });

  it("copies the key that decrypts the app's secrets", async () => {
    await writeFile(join(appSessionData, "Local State"), "key");

    const { path } = create(101);

    expect(await readFile(join(path, "Local State"), "utf8")).toBe("key");
  });

  it("removes its directory, and those of processes that were killed", async () => {
    const killed = create(101);
    const running = create(102, [101]);

    const next = create(103, [102]);
    expect(existsSync(killed.path)).toBe(false);
    expect(existsSync(running.path)).toBe(true);

    next.remove();
    expect(existsSync(next.path)).toBe(false);
  });

  it("does not reuse files left by an earlier process with the same id", async () => {
    const { path } = create(101);
    await writeFile(join(path, "Preferences"), "old");

    create(101, [101]);

    expect(await readdir(path)).toEqual([]);
  });
});
