import { DEFAULT_PREFS } from "@pond/schema";
import type { WireSave } from "@shared/wire";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enrichmentMonitor } from "@/features/enrichment/state/enrichment-monitor";
import { normalise } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import { loadPrefs } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { mediaEmbeddingEnricher } from "./enrichers/media-embedding";
import { startEnrichmentSweep } from "./sweep";

const poster = {
  kind: "poster",
  path: "poster.jpg",
  sha256: "poster",
  size: 1,
  mimeType: "image/jpeg",
};
const video = {
  kind: "video",
  path: "clip.mp4",
  sha256: "clipclip",
  size: 1,
  mimeType: "video/mp4",
};

const card = {
  kind: "tweet_screenshot_light",
  path: "card.png",
  sha256: "card",
  size: 1,
  mimeType: "image/png",
};

let library: Array<WireSave> = [];
let sampled: Array<string> = [];
let stop: () => void = () => {};

function readable(row: WireSave | undefined): Save {
  const save = normalise(row);
  if (!save) throw new Error("The fixture should be a readable Save");
  return save;
}

function hold(id: string): void {
  pool.upsert(readable(library.find((row) => row.id === id)));
}

function download(id: string): void {
  library = library.map((row) =>
    row.id === id ? { ...row, files: [video, poster] } : row,
  );
}

beforeEach(async () => {
  vi.useFakeTimers();
  sampled = [];
  library = ["held", "unloaded"].map((id) =>
    wireSave({ id, source: "twitter", mediaType: "video", files: [poster] }),
  );
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () => ({
        ...DEFAULT_PREFS,
        ai: { ...DEFAULT_PREFS.ai, semanticSearch: false, enableClip: true },
        preferences: { ...DEFAULT_PREFS.preferences, tweetCover: "screenshot" },
      }),
      "saves.listPage": () => ({ rows: library, nextCursor: null, total: 2 }),
      "saves.getMany": ({ ids }) =>
        library.filter((row) => ids.includes(row.id)),
      /** Reaching the sampler is enough: reading frames needs a real video. */
      "video.sampleFrames": ({ src }) => {
        sampled.push(src);
        return { ok: false, error: "No frames in a test." };
      },
    },
  });
  await loadPrefs();
});

afterEach(() => {
  stop();
  pool.clear();
  vi.useRealTimers();
});

/** One test, because the sweep starts once per window. */
it("reads a video when its file arrives, whether or not the window holds the Save", async () => {
  hold("held");
  stop = startEnrichmentSweep();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sampled).toEqual([]);
  expect(enrichmentMonitor.snapshot()).toMatchObject({
    inflight: 0,
    failures: [],
  });

  download("held");
  hold("held");
  await vi.advanceTimersByTimeAsync(5000);
  expect(sampled).toEqual(["pond://held/clip.mp4?v=clipclip"]);

  download("unloaded");
  bridge.emit("onSyncAction", {
    id: 1,
    batchId: "batch",
    actor: "system",
    action: "U",
    modelName: "save",
    modelId: "unloaded",
    data: { files: [video, poster] },
    prevData: null,
    actorReason: null,
    createdAt: 0,
  });
  await vi.advanceTimersByTimeAsync(5000);
  expect(sampled.slice(1)).toEqual(["pond://unloaded/clip.mp4?v=clipclip"]);
});

it("reads the video of a post whose card shows a picture of the post", async () => {
  await mediaEmbeddingEnricher.run(
    readable(
      wireSave({
        id: "card",
        source: "twitter",
        mediaType: "video",
        files: [card, video],
      }),
    ),
  );
  expect(sampled).toEqual(["pond://card/clip.mp4?v=clipclip"]);
});
