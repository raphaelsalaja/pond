import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  hardwareAccelerationOff,
  recordHardwareAcceleration,
  syncHardwareAcceleration,
} from "./hardware-acceleration";

let userData = "";

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), "pond-gpu-"));
});

afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

function withAcceleration(enabled: boolean): Prefs {
  return {
    ...DEFAULT_PREFS,
    system: { ...DEFAULT_PREFS.system, hardwareAcceleration: enabled },
  };
}

it("leaves acceleration on until the setting turns it off", () => {
  expect(hardwareAccelerationOff(userData)).toBe(false);
  recordHardwareAcceleration(userData, false);
  expect(hardwareAccelerationOff(userData)).toBe(true);
  recordHardwareAcceleration(userData, false);
  expect(hardwareAccelerationOff(userData)).toBe(true);
  recordHardwareAcceleration(userData, true);
  expect(hardwareAccelerationOff(userData)).toBe(false);
});

it("records the saved setting at launch and whenever prefs change", async () => {
  const listeners: Array<(prefs: Prefs) => void> = [];
  syncHardwareAcceleration({
    userData,
    getPrefs: async () => withAcceleration(false),
    subscribePrefs: (next) => {
      listeners.push(next);
      return () => {};
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(hardwareAccelerationOff(userData)).toBe(true);

  for (const listener of listeners) listener(withAcceleration(true));
  expect(hardwareAccelerationOff(userData)).toBe(false);
});
