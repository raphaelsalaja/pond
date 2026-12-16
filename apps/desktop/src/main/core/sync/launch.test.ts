import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import { describe, expect, it, vi } from "vitest";
import { startLaunchSync } from "./launch";

function prefs(launch: boolean): Prefs {
  return { ...DEFAULT_PREFS, sync: { ...DEFAULT_PREFS.sync, launch } };
}

function deps(input: {
  launch: boolean;
  fetchOnThisDevice?: boolean;
  online?: boolean;
  blocked?: boolean;
}) {
  const d = {
    getPrefs: async () => ({
      ...prefs(input.launch),
      system: {
        ...DEFAULT_PREFS.system,
        fetchOnThisDevice: input.fetchOnThisDevice ?? true,
      },
    }),
    isOnline: () => input.online ?? true,
    isBlocked: () => input.blocked ?? false,
    syncAll: async () => {},
  };
  vi.spyOn(d, "syncAll");
  return d;
}

describe("startLaunchSync", () => {
  it("does nothing while the preference is disabled", async () => {
    const d = deps({ launch: false });
    await expect(startLaunchSync(d)).resolves.toBe("disabled");
    expect(d.syncAll).not.toHaveBeenCalled();
  });

  it("skips launch fetches on a computer that opted out", async () => {
    const d = deps({ launch: true, fetchOnThisDevice: false });
    await expect(startLaunchSync(d)).resolves.toBe("disabled");
    expect(d.syncAll).not.toHaveBeenCalled();
  });

  it("does not start while offline or blocked by storage", async () => {
    const offline = deps({ launch: true, online: false });
    await expect(startLaunchSync(offline)).resolves.toBe("offline");
    expect(offline.syncAll).not.toHaveBeenCalled();

    const blocked = deps({ launch: true, blocked: true });
    await expect(startLaunchSync(blocked)).resolves.toBe("storage_blocked");
    expect(blocked.syncAll).not.toHaveBeenCalled();
  });

  it("starts one background global sync when enabled", async () => {
    const d = deps({ launch: true });
    await expect(startLaunchSync(d)).resolves.toBe("started");
    expect(d.syncAll).toHaveBeenCalledOnce();
  });
});
