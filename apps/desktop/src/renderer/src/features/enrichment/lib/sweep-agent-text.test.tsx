import { DEFAULT_PREFS } from "@pond/schema";
import type { MediaUnderstandResult } from "@shared/query-contracts-system";
import type { SavesMutationQueryInputs } from "@shared/saves-mutation-contracts";
import type { WireSave } from "@shared/wire";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { normalise } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/pool";
import { loadPrefs } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { rescanEnrichment } from "./sweep";
import { recaption } from "./tasks";

const PREFS = {
  ...DEFAULT_PREFS,
  ai: {
    ...DEFAULT_PREFS.ai,
    semanticSearch: false,
    enableCaption: true,
    mediaUnderstandingMode: "gemma4" as const,
  },
};
const AGENT = "agent:test-model";
const LOCAL = { caption: "Local caption.", captionModel: "local-model" };

let answer: MediaUnderstandResult;
let asked: Array<string> = [];
let writes: Array<SavesMutationQueryInputs["saves.patchDerived"]> = [];

/** Each test uses its own Save, because the sweep remembers requests for the life of the window. */
function hold(id: string): void {
  const row: WireSave = wireSave({
    id,
    mediaType: "image",
    status: "complete",
    caption: "Agent caption.",
    captionModel: AGENT,
    ocrText: "AGENT",
    ocrModel: AGENT,
    files: [
      {
        kind: "image",
        path: "photo.png",
        sha256: "hash",
        size: 1,
        mimeType: "image/png",
      },
    ],
  });
  const save = normalise(row);
  if (!save) throw new Error("Fixture must produce a Save.");
  pool.upsert(save);
}

beforeEach(async () => {
  vi.useFakeTimers();
  answer = { ok: true, text: LOCAL.caption, model: LOCAL.captionModel };
  asked = [];
  writes = [];
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () => PREFS,
      "saves.understandMedia": ({ saveId }) => {
        asked.push(saveId);
        return answer;
      },
      "saves.patchDerived": (input) => {
        writes.push(input);
        return { ok: true };
      },
    },
  });
  await loadPrefs();
});

afterEach(() => {
  vi.useRealTimers();
  pool.clear();
});

it("keeps agent text through an automatic pass", async () => {
  hold("automatic");
  rescanEnrichment(["automatic"]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked).toEqual([]);
  expect(writes).toEqual([]);
});

it("replaces agent text when a person reprocesses it, and only that field", async () => {
  hold("asked");
  await expect(recaption(["asked"])).resolves.toMatchObject({ ok: true });
  /** Until the new caption lands, the agent's stays and still says so. */
  expect(pool.get("asked")?.captionModel).toBe(AGENT);
  await vi.advanceTimersByTimeAsync(5000);
  expect(writes).toEqual([
    { id: "asked", patch: LOCAL, replaces: { captionModel: AGENT } },
  ]);
  expect(pool.get("asked")).toMatchObject({ ...LOCAL, ocrText: "AGENT" });
});

it("keeps agent text when the local model can't read the file", async () => {
  hold("unfinished");
  answer = { ok: false, reason: "missing" };
  await recaption(["unfinished"]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked).toEqual(["unfinished"]);
  expect(writes).toEqual([]);
  /** The request is answered, so later passes don't run the model again. */
  rescanEnrichment(["unfinished"]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked).toEqual(["unfinished"]);
  expect(pool.get("unfinished")).toMatchObject({
    caption: "Agent caption.",
    captionModel: AGENT,
  });
});
