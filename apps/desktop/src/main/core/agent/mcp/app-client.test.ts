import { describe, expect, it } from "vitest";
import type { SpawnOpenProcess } from "../../../lib/open-app-instance";
import { launchPond } from "./app-client";

describe("launchPond", () => {
  it("strips ELECTRON_RUN_AS_NODE when launching the macOS bundle", () => {
    let spawned: Parameters<SpawnOpenProcess> | null = null;
    const ok = launchPond({
      platform: "darwin",
      env: { PATH: "/usr/bin", ELECTRON_RUN_AS_NODE: "1" },
      isPackaged: true,
      execPath: "/Applications/Pond.app/Contents/MacOS/Pond",
      spawnProcess: (...params) => {
        spawned = params;
        return { unref: () => {}, once: () => {} };
      },
    });

    expect(ok).toBe(true);
    expect(spawned).toEqual([
      "open",
      ["-n", "/Applications/Pond.app"],
      { detached: true, stdio: "ignore", env: { PATH: "/usr/bin" } },
    ]);
  });

  it("strips ELECTRON_RUN_AS_NODE when spawning the executable on other platforms", () => {
    let spawned: Parameters<SpawnOpenProcess> | null = null;
    const ok = launchPond({
      platform: "linux",
      env: { DISPLAY: ":0", ELECTRON_RUN_AS_NODE: "1" },
      isPackaged: true,
      execPath: "/opt/Pond/pond",
      spawnProcess: (...params) => {
        spawned = params;
        return { unref: () => {}, once: () => {} };
      },
    });

    expect(ok).toBe(true);
    expect(spawned).toEqual([
      "/opt/Pond/pond",
      [],
      { detached: true, stdio: "ignore", env: { DISPLAY: ":0" } },
    ]);
  });

  it("refuses to cold-start when running inside a sandbox", () => {
    expect(
      launchPond({
        platform: "darwin",
        env: { POND_SANDBOX: "/tmp/sandbox" },
        isPackaged: true,
        execPath: "/Applications/Pond.app/Contents/MacOS/Pond",
      }),
    ).toBe(false);
  });
});
