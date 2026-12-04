import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { rescanEnrichment, startEnrichmentSweep } from "./sweep";

let checks = 0;
let stop: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  checks = 0;
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "library.rescan": () => {
        checks += 1;
        return { updated: 0, total: 0, missingFiles: [] };
      },
    },
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("checks every original only when asked, not each time processing resumes", async () => {
  stop = startEnrichmentSweep();
  await vi.advanceTimersByTimeAsync(1000);

  for (const memoryPressure of ["critical", "normal"] as const) {
    bridge.emit("onMachinePace", {
      thermal: "nominal",
      onBattery: false,
      memoryPressure,
    });
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(checks).toBe(0);

  rescanEnrichment();
  await vi.advanceTimersByTimeAsync(1000);
  expect(checks).toBe(1);
});
