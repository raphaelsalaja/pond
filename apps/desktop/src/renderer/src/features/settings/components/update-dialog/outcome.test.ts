import { describe, expect, it, vi } from "vitest";
import type { NotifyOptions } from "@/shared/lib/toast";
import { announceUpdateOutcome, updateOutcomeToast } from "./outcome";

describe("updateOutcomeToast", () => {
  it("confirms the version the restart installed", () => {
    expect(
      updateOutcomeToast({
        result: "installed",
        version: "2.10.0",
        previous: "2.9.3",
      }),
    ).toMatchObject({ title: "Updated to Pond 2.10.0", status: "success" });
  });

  it("says when Pond came back on the old version, and offers another try", () => {
    const toast = updateOutcomeToast({
      result: "failed",
      version: "2.10.0",
      previous: "2.9.3",
    });
    expect(toast).toMatchObject({
      title: "Couldn't Install Pond 2.10.0",
      description: "Pond is still on 2.9.3. Check for updates to try again.",
      status: "error",
      timeout: 0,
      action: { label: "Try Again" },
    });
  });
});

describe("announceUpdateOutcome", () => {
  it("shows one toast for the outcome main reports", async () => {
    const shown: Array<NotifyOptions> = [];
    await announceUpdateOutcome({
      lastInstall: async () => ({
        result: "installed",
        version: "2.10.0",
        previous: "2.9.3",
      }),
      notify: (options) => {
        shown.push(options);
      },
    });
    expect(shown.map((toast) => toast.title)).toEqual([
      "Updated to Pond 2.10.0",
    ]);
  });

  it("stays quiet with nothing to report or a failed lookup", async () => {
    const notify = vi.fn();
    await announceUpdateOutcome({ lastInstall: async () => null, notify });
    await announceUpdateOutcome({
      lastInstall: async () => {
        throw new Error("ipc closed");
      },
      notify,
    });
    expect(notify).not.toHaveBeenCalled();
  });
});
