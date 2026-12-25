import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { withFileLock } from "./file-lock";

const dirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function lockPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pond-file-lock-"));
  dirs.push(dir);
  return join(dir, "index.db.memory-lock");
}

/** The error Windows gives when opening a file another holder is still deleting. */
function deletePending(): Error {
  return Object.assign(new Error("EPERM: operation not permitted"), {
    code: "EPERM",
  });
}

async function refuseOpen(): Promise<never> {
  throw deletePending();
}

/** The pid of a process that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""], {
    env: { ELECTRON_RUN_AS_NODE: "1" },
  });
  if (!child.pid) throw new Error("couldn't start a child process");
  return child.pid;
}

describe("file lock", () => {
  let exited = 0;
  beforeAll(() => {
    exited = deadPid();
  });

  it("runs one holder at a time and removes the lock after", async () => {
    const path = await lockPath();
    const order: Array<string> = [];
    const hold = (name: string) =>
      withFileLock(path, async () => {
        order.push(`${name} in`);
        await sleep(30);
        order.push(`${name} out`);
      });
    await Promise.all([hold("a"), hold("b")]);
    /** Either may win the first open; the other only starts after it leaves. */
    const first = order[0]?.charAt(0) ?? "";
    const second = first === "a" ? "b" : "a";
    expect(order).toEqual([
      `${first} in`,
      `${first} out`,
      `${second} in`,
      `${second} out`,
    ]);
    await expect(readFile(path)).rejects.toThrow();
  });

  it("heartbeats a lock while a long operation holds it", async () => {
    const path = await lockPath();
    let created = 0;
    let refreshed = 0;
    await withFileLock(
      path,
      async () => {
        created = (await stat(path)).mtimeMs;
        await sleep(30);
        refreshed = (await stat(path)).mtimeMs;
      },
      { heartbeatMs: 5 },
    );
    expect(refreshed).toBeGreaterThan(created);
  });

  it("releases the lock when the holder throws", async () => {
    const path = await lockPath();
    await expect(
      withFileLock(path, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await withFileLock(path, async () => "next")).toEqual({
      locked: true,
      value: "next",
    });
  });

  it("takes over a lock left by a process that exited", async () => {
    const path = await lockPath();
    await writeFile(path, `${exited} left-behind`);
    expect(
      await withFileLock(path, async () => "mine", { waitMs: 500 }),
    ).toEqual({
      locked: true,
      value: "mine",
    });
  });

  it("lets only one of two processes take over a dead owner's lock", async () => {
    const path = await lockPath();
    await writeFile(path, `${exited} left-behind`);
    /** Each removal lands 10ms later than the one before, so a takeover that checks, then removes, deletes the other's new lock. */
    let removals = 0;
    const removeFile = async (file: string) => {
      removals += 1;
      await sleep(10 * removals);
      await rm(file, { force: true });
    };
    let holders = 0;
    let most = 0;
    const hold = () =>
      withFileLock(
        path,
        async () => {
          holders += 1;
          most = Math.max(most, holders);
          await sleep(50);
          holders -= 1;
        },
        { removeFile },
      );
    await Promise.all([hold(), hold()]);
    expect(most).toBe(1);
    await expect(readFile(path)).rejects.toThrow();
  });

  it("clears a takeover left by a process that exited mid-takeover", async () => {
    const path = await lockPath();
    await writeFile(path, `${exited} left-behind`);
    await writeFile(`${path}.takeover`, `${exited} taking-over`);
    expect(
      await withFileLock(path, async () => "mine", { waitMs: 500 }),
    ).toEqual({
      locked: true,
      value: "mine",
    });
    await expect(readFile(`${path}.takeover`)).rejects.toThrow();
  });

  it("lets one process at a time in when several find an abandoned takeover", async () => {
    let most = 0;
    /** Removals overlap in a different order each round, and each round has its own lock. */
    const compete = async (round: number) => {
      const path = await lockPath();
      await writeFile(path, `${exited} left-behind`);
      await writeFile(`${path}.takeover`, `${exited} taking-over`);
      let removals = 0;
      const removeFile = async (file: string) => {
        removals += 1;
        await sleep((removals * (round + 3)) % 25);
        await rm(file, { force: true });
      };
      let holders = 0;
      const hold = () =>
        withFileLock(
          path,
          async () => {
            holders += 1;
            most = Math.max(most, holders);
            await sleep(15);
            holders -= 1;
          },
          { removeFile },
        );
      await Promise.all([hold(), hold(), hold(), hold(), hold()]);
      await expect(readFile(path)).rejects.toThrow();
      await expect(readFile(`${path}.takeover`)).rejects.toThrow();
    };
    await Promise.all(Array.from({ length: 10 }, (_, round) => compete(round)));
    expect(most).toBe(1);
  });

  it("takes over a lock older than any real write", async () => {
    const path = await lockPath();
    await writeFile(path, `${process.ppid} stuck`);
    const old = new Date(Date.now() - 60_000);
    await utimes(path, old, old);
    expect(
      await withFileLock(path, async () => "mine", { waitMs: 500 }),
    ).toEqual({
      locked: true,
      value: "mine",
    });
  });

  it("retries an open Windows refuses while another holder deletes the lock", async () => {
    const path = await lockPath();
    let opens = 0;
    const openNewFile = async (file: string) => {
      opens += 1;
      if (opens === 1) throw deletePending();
      return open(file, "wx");
    };
    expect(
      await withFileLock(path, async () => "mine", { openNewFile }),
    ).toEqual({
      locked: true,
      value: "mine",
    });
    expect(opens).toBe(2);
  });

  it("throws a permission error that outlasts the wait", async () => {
    const path = await lockPath();
    await expect(
      withFileLock(path, async () => "never", {
        waitMs: 50,
        openNewFile: refuseOpen,
      }),
    ).rejects.toThrow("EPERM");
  });

  it("gives up when a live process keeps the lock", async () => {
    const path = await lockPath();
    await writeFile(path, `${process.ppid} busy`);
    expect(
      await withFileLock(path, async () => "never", { waitMs: 100 }),
    ).toEqual({
      locked: false,
    });
    expect(await readFile(path, "utf8")).toBe(`${process.ppid} busy`);
  });
});
