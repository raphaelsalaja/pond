import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import { describe, expect, it } from "vitest";
import { createRuntimeControls } from "./runtime-controls";

function setup(isPackaged = false) {
  const events: Array<string> = [];
  let prefs = structuredClone(DEFAULT_PREFS);
  let readError: Error | null = null;
  let closeError: Error | null = null;
  let startError: Error | null = null;
  const controls = createRuntimeControls({
    async getPrefs() {
      events.push("read");
      if (readError) throw readError;
      return prefs;
    },
    invalidatePrefs() {
      events.push("invalidate");
    },
    async startHttpServer(port, bind) {
      events.push(`start:${port}:${bind}`);
      if (startError) throw startError;
      return {
        port,
        host: bind === "lan" ? "0.0.0.0" : "127.0.0.1",
        async close() {
          events.push("close");
          if (closeError) throw closeError;
        },
      };
    },
    async setTrayVisible(visible) {
      events.push(`tray:${visible}`);
    },
    refreshTray() {
      events.push("refresh-tray");
    },
    isPackaged,
    async setLoginItemSettings(settings) {
      events.push(`login:${settings.openAtLogin}`);
    },
    setCloseToTray(enabled) {
      events.push(`close-to-tray:${enabled}`);
    },
    async applyAppIcon(windowPrefs) {
      events.push(`icon:${windowPrefs.appIcon}`);
    },
    warn() {
      events.push("warning");
    },
  });
  return {
    controls,
    events,
    setPrefs(next: Prefs) {
      prefs = next;
    },
    failRead() {
      readError = new Error("unavailable preferences");
    },
    failClose() {
      closeError = new Error("close failed");
    },
    failStart(error: Error | null) {
      startError = error;
    },
  };
}

describe("runtime controls", () => {
  it("restarts with refreshed preferences after closing the current server", async () => {
    const run = setup();
    await run.controls.startHttpServer();
    run.events.length = 0;
    run.setPrefs({
      ...DEFAULT_PREFS,
      api: { ...DEFAULT_PREFS.api, port: 4567, bindAddress: "lan" },
    });
    await expect(run.controls.restartHttpServer()).resolves.toEqual({
      port: 4567,
      host: "0.0.0.0",
    });
    expect(run.events).toEqual([
      "invalidate",
      "read",
      "close",
      "start:4567:lan",
    ]);
    await run.controls.closeHttpServer();
    expect(run.events.at(-1)).toBe("close");
  });

  it("reports whether the Local API is listening", async () => {
    const run = setup();
    expect(run.controls.httpServerStatus()).toEqual({
      running: false,
      error: null,
    });
    await run.controls.startHttpServer();
    expect(run.controls.httpServerStatus()).toEqual({
      running: true,
      port: DEFAULT_PREFS.api.port,
      host: "127.0.0.1",
    });
    await run.controls.closeHttpServer();
    expect(run.controls.httpServerStatus()).toEqual({
      running: false,
      error: null,
    });
  });

  it("says why the Local API couldn't start, then clears it once it does", async () => {
    const run = setup();
    run.failStart(
      Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" }),
    );
    await expect(run.controls.startHttpServer()).rejects.toThrow("EADDRINUSE");
    expect(run.controls.httpServerStatus()).toEqual({
      running: false,
      error: `Another app is using port ${DEFAULT_PREFS.api.port}.`,
    });
    run.failStart(null);
    await run.controls.restartHttpServer();
    expect(run.controls.httpServerStatus()).toMatchObject({ running: true });
  });

  it("stops reporting the old server once a restart fails", async () => {
    const run = setup();
    await run.controls.startHttpServer();
    run.failStart(new Error("boom"));
    await expect(run.controls.restartHttpServer()).rejects.toThrow("boom");
    expect(run.controls.httpServerStatus()).toEqual({
      running: false,
      error: "Pond couldn't start the Local API.",
    });
  });

  it("keeps the current server running when preferences cannot be read", async () => {
    const run = setup();
    await run.controls.startHttpServer();
    run.events.length = 0;
    run.failRead();
    await expect(run.controls.restartHttpServer()).rejects.toThrow(
      "unavailable preferences",
    );
    expect(run.events).toEqual(["invalidate", "read"]);
  });

  it("still attempts restart when closing the old server fails", async () => {
    const run = setup();
    await run.controls.startHttpServer();
    run.events.length = 0;
    run.failClose();
    await run.controls.restartHttpServer();
    expect(run.events.slice(0, 4)).toEqual([
      "invalidate",
      "read",
      "close",
      "warning",
    ]);
    expect(run.events.at(-1)).toMatch(/^start:/);
  });

  it.each([
    { packaged: false, login: [] },
    {
      packaged: true,
      login: [`login:${DEFAULT_PREFS.quickCapture.launchAtLogin}`],
    },
  ])(
    "applies runtime preferences with packaged=$packaged",
    async ({ packaged, login }) => {
      const run = setup(packaged);
      await run.controls.applyPrefsAtRuntime();
      expect(run.events).toEqual([
        "invalidate",
        "read",
        `tray:${DEFAULT_PREFS.quickCapture.menuBarIcon}`,
        "refresh-tray",
        ...login,
        `close-to-tray:${DEFAULT_PREFS.window.closeToTray === true}`,
        `icon:${DEFAULT_PREFS.window.appIcon}`,
      ]);
    },
  );

  it("applies window preferences without applying unrelated runtime settings", async () => {
    const run = setup();
    await run.controls.applyWindowPrefsAtRuntime();
    expect(run.events).toEqual([
      "invalidate",
      "read",
      `close-to-tray:${DEFAULT_PREFS.window.closeToTray === true}`,
    ]);
  });
});
