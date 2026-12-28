import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  holderFile,
  holdLibrary,
  isSameStart,
  processStart,
  readHolder,
} from "./library-holder";

/** A pid no process has: the largest a 32-bit pid can be. */
const DEAD_PID = 2 ** 31 - 2;

function same(recorded: number, reported: number): boolean {
  return isSameStart(String(recorded), String(reported), "win32");
}

describe("the Library holder", () => {
  let dir = "";
  let file = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-holder-"));
    file = holderFile({ indexesDir: dir, libraryId: "lib" });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("names who holds the Library until it lets go", async () => {
    const hold = await holdLibrary(file, "app");
    if (!hold.held) throw new Error("The Library was free.");
    expect(readHolder(file)).toMatchObject({ pid: process.pid, host: "app" });
    hold.release();
    expect(readHolder(file)).toBeNull();
    expect(existsSync(file)).toBe(false);
  });

  it("refuses a second holder while the first is alive", async () => {
    const first = await holdLibrary(file, "app");
    const second = await holdLibrary(file, "agent");
    expect(second).toMatchObject({ held: false, by: { host: "app" } });
    if (first.held) first.release();
  });

  it("waits for a holder that finishes in time", async () => {
    const first = await holdLibrary(file, "agent");
    if (!first.held) throw new Error("The Library was free.");
    setTimeout(first.release, 50);
    const second = await holdLibrary(file, "agent", { waitMs: 5000 });
    expect(second.held).toBe(true);
    if (second.held) second.release();
  });

  it("takes over from a holder whose process has exited", async () => {
    writeFileSync(
      file,
      JSON.stringify({ pid: DEAD_PID, token: "gone", host: "app" }),
    );
    expect(readHolder(file)).toBeNull();
    const hold = await holdLibrary(file, "agent");
    expect(hold.held).toBe(true);
    if (hold.held) hold.release();
  });

  it("takes over at once from a holder left by a process before a restart", async () => {
    /** This test's own pid stands in for the unrelated process that got the old pid after the restart. */
    writeFileSync(
      file,
      JSON.stringify({
        pid: process.pid,
        token: "before-restart",
        host: "app",
        boot: Date.now() - uptime() * 1000 - 86_400_000,
      }),
    );
    expect(readHolder(file)).toBeNull();
    /** Not forced: the holder counted as gone, so nothing waited out the 15 seconds. */
    const hold = await holdLibrary(file, "app", {
      waitMs: 15_000,
      force: true,
    });
    expect(hold).toMatchObject({ held: true, forced: false });
    if (hold.held) hold.release();
  });

  it.skipIf(process.platform === "win32")(
    "takes over from a holder whose pid now belongs to a later process",
    async () => {
      writeFileSync(
        file,
        JSON.stringify({
          pid: process.ppid,
          token: "crashed",
          host: "app",
          boot: Date.now() - uptime() * 1000,
          started: "Thu Jan  1 00:00:00 1970",
        }),
      );
      expect(readHolder(file)).toBeNull();
      const hold = await holdLibrary(file, "agent");
      expect(hold).toMatchObject({ held: true, forced: false });
      if (hold.held) hold.release();
    },
  );

  it.skipIf(process.platform === "win32")(
    "keeps a holder whose process is the one that took it",
    async () => {
      const hold = await holdLibrary(file, "app");
      if (!hold.held) throw new Error("The Library was free.");
      /** Read as another process would: by pid, restart and start time, not by token. */
      const other = JSON.parse(readFileSync(file, "utf8"));
      /** The first process the computer started, long before this one: start times are whole seconds, and a test's parent can share its second. */
      writeFileSync(file, JSON.stringify({ ...other, pid: 1 }));
      expect(readHolder(file)).toBeNull();
      writeFileSync(file, JSON.stringify(other));
      expect(readHolder(file)).toMatchObject({ host: "app" });
      rmSync(file);
    },
  );

  describe.runIf(process.platform === "win32")("on Windows", () => {
    /** Started after this process, as a process given a dead holder's pid is. */
    let later: ChildProcess | undefined;
    let laterStart: string | null = null;
    let reported: string | null = null;
    /** PowerShell can take seconds to start on a busy runner, so the reads happen once, here. */
    const SETUP_MS = 30_000;
    beforeAll(async () => {
      later = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
      await once(later, "spawn");
      reported = processStart(process.pid);
      if (reported === null) {
        const probe = spawnSync(
          "powershell.exe",
          [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `(Get-Process -Id ${process.pid}).StartTime.ToFileTimeUtc()`,
          ],
          { encoding: "utf8", timeout: 20_000 },
        );
        throw new Error(
          `probe: ${JSON.stringify({ status: probe.status, signal: probe.signal, stdout: probe.stdout, stderr: probe.stderr, error: String(probe.error) })}`,
        );
      }
      laterStart = later.pid ? processStart(later.pid) : null;
    }, SETUP_MS);
    afterAll(() => {
      later?.kill();
    });

    it("records a start that matches what the system reports for it", async () => {
      const hold = await holdLibrary(file, "app");
      if (!hold.held) throw new Error("The Library was free.");
      const { started } = JSON.parse(readFileSync(file, "utf8"));
      expect(reported).toMatch(/^\d+$/);
      expect(isSameStart(started, reported ?? "")).toBe(true);
      hold.release();
    });

    it("takes over from a holder whose pid now belongs to a later process", async () => {
      const crashed = await holdLibrary(file, "app");
      if (!crashed.held) throw new Error("The Library was free.");
      const other = JSON.parse(readFileSync(file, "utf8"));
      /** The holder started, and crashed, five seconds before the process that has its pid now. */
      writeFileSync(
        file,
        JSON.stringify({
          ...other,
          pid: later?.pid,
          started: String(Number(laterStart) - 5000),
        }),
      );
      const hold = await holdLibrary(file, "agent", {
        startOf: () => laterStart,
      });
      expect(laterStart).toMatch(/^\d+$/);
      expect(hold).toMatchObject({ held: true, forced: false });
      if (hold.held) hold.release();
    });
  });

  it("tells a Windows holder from a later process with its pid by when each started", () => {
    const started = 1_700_000_000_000;
    /** A process counts its own running time from a moment after the system started it. */
    expect(same(started + 800, started)).toBe(true);
    expect(same(started, started + 30_000)).toBe(false);
    expect(same(started, started - 3_600_000)).toBe(false);
    /** A holder file written by an older Pond, or on another system, decides nothing. */
    expect(
      isSameStart("Thu Jan  1 00:00:00 1970", "1700000000000", "win32"),
    ).toBe(true);
    expect(isSameStart("a", "a", "darwin")).toBe(true);
    expect(isSameStart("a", "b", "darwin")).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "knows a holder as the same process whatever time zone each side runs in",
    async () => {
      /** An agent started from a shell with its own TZ, and Pond with the system's. */
      vi.stubEnv("TZ", "Pacific/Auckland");
      const recorded = processStart(1);
      expect(recorded).not.toBeNull();
      writeFileSync(
        file,
        JSON.stringify({
          pid: 1,
          token: "pond",
          host: "app",
          boot: Date.now() - uptime() * 1000,
          started: recorded,
        }),
      );
      vi.stubEnv("TZ", "America/Los_Angeles");
      expect(processStart(1)).toBe(recorded);
      expect(readHolder(file)).toMatchObject({ pid: 1, host: "app" });
      expect(await holdLibrary(file, "agent")).toMatchObject({ held: false });
      vi.unstubAllEnvs();
      rmSync(file);
    },
  );

  it.skipIf(process.platform === "win32")(
    "asks for a holder's start time once while it waits, not on every retry",
    async () => {
      writeFileSync(
        file,
        JSON.stringify({
          pid: 1,
          token: "pond",
          host: "app",
          boot: Date.now() - uptime() * 1000,
          started: processStart(1),
        }),
      );
      let asked = 0;
      /** Some twelve retries. */
      expect(
        await holdLibrary(file, "agent", {
          waitMs: 300,
          startOf: (pid) => {
            asked += 1;
            return processStart(pid);
          },
        }),
      ).toMatchObject({ held: false });
      expect(asked).toBe(1);
      rmSync(file);
    },
  );

  it("takes over from a file that names no holder", async () => {
    writeFileSync(file, "not a holder");
    const hold = await holdLibrary(file, "app");
    expect(hold.held).toBe(true);
    if (hold.held) hold.release();
  });

  it("lets the app take the Library from an edit that never finishes", async () => {
    const stuck = await holdLibrary(file, "agent");
    if (!stuck.held) throw new Error("The Library was free.");
    expect(stuck.lost()).toBe(false);
    const app = await holdLibrary(file, "app", { waitMs: 50, force: true });
    expect(app).toMatchObject({ held: true, forced: true });
    /** The edit can tell, before it commits, that the Library is no longer its own. */
    expect(stuck.lost()).toBe(true);
    expect(readHolder(file)).toMatchObject({ host: "app" });
    /** The edit that lost the Library must not remove the app's hold when it ends. */
    stuck.release();
    expect(readHolder(file)).toMatchObject({ host: "app" });
    if (app.held) app.release();
  });

  it("leaves no stray files behind", async () => {
    const hold = await holdLibrary(file, "app");
    await holdLibrary(file, "agent");
    if (hold.held) hold.release();
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(dir)).toEqual([]);
  });
});
