import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { describe, expect, it, vi } from "vitest";
import type { Save } from "@/features/saves/types";
import {
  createEnrichmentPreferenceAccess,
  isMissingMediaFailure,
  saveNeedsEnrichment,
  subscribeMediaUnderstandingRefresh,
} from "./sweep";
import type { Enricher } from "./types";

function save(): Save {
  return {
    id: "save-1",
    source: "local",
    sourceId: "source-1",
    url: "",
    title: null,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: "image",
    files: [],
    tags: [],
    status: "complete",
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
  };
}

function prefs(patch: Partial<Prefs["ai"]> = {}): Prefs {
  return {
    ...DEFAULT_PREFS,
    ai: { ...DEFAULT_PREFS.ai, ...patch },
  };
}

describe("missing originals", () => {
  it("does not schedule a complete save whose files are already missing", () => {
    const target = save();
    expect(saveNeedsEnrichment(target, new Set())).toBe(true);
    expect(saveNeedsEnrichment(target, new Set([target.id]))).toBe(false);
    expect(
      saveNeedsEnrichment({ ...target, status: "failed" }, new Set()),
    ).toBe(false);
  });

  it("treats a missing media fetch as files missing rather than another enrichment pass", () => {
    expect(
      isMissingMediaFailure(
        new Error(
          "fetch failed (404) for pond://01M6G9W0KWQJNCXVE71HCTPDDS/Screenshot.png",
        ),
      ),
    ).toBe(true);
    const gemma = new Error("Local media understanding failed: missing");
    gemma.name = "GemmaMediaUnderstandingError";
    expect(isMissingMediaFailure(gemma)).toBe(true);
    expect(isMissingMediaFailure(new Error("model crashed"))).toBe(false);
  });
});

describe("enrichment sweep preferences", () => {
  it("passes current non-default media preferences to eligibility and runs", async () => {
    const current = prefs({
      mediaUnderstandingMode: "gemma4",
      mediaUnderstandingProvider: "lmstudio",
      mediaUnderstandingModelId: "gemma4:e4b",
    });
    const enricher: Enricher = {
      id: "test",
      enabled: () => true,
      eligible: () => true,
      run: async () => null,
    };
    const eligible = vi.spyOn(enricher, "eligible");
    const run = vi.spyOn(enricher, "run");
    const access = createEnrichmentPreferenceAccess(() => current);
    const target = save();

    expect(access.eligible(enricher, target)).toBe(true);
    await access.run(enricher, target);
    expect(eligible).toHaveBeenCalledExactlyOnceWith(target, current.ai);
    expect(run).toHaveBeenCalledExactlyOnceWith(target, current.ai);
  });

  it("prepares nothing on a computer that opted out, and rescans when it opts back in", () => {
    const enricher: Enricher = {
      id: "test",
      enabled: () => true,
      eligible: () => true,
      run: async () => null,
    };
    let current = prefs();
    const access = createEnrichmentPreferenceAccess(() => current);
    expect(access.enabled(enricher)).toBe(true);

    const refresh = vi.fn();
    const listeners = new Set<() => void>();
    subscribeMediaUnderstandingRefresh({
      getPrefs: () => current,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      refresh,
    });
    const device = (processOnThisDevice: boolean): void => {
      current = {
        ...current,
        system: { ...current.system, processOnThisDevice },
      };
      for (const listener of listeners) listener();
    };

    device(false);
    expect(access.enabled(enricher)).toBe(false);
    device(true);
    expect(access.enabled(enricher)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("rescans when processing features or media routing change", () => {
    let current = prefs();
    const listeners = new Set<() => void>();
    const refresh = vi.fn();
    const unsubscribe = subscribeMediaUnderstandingRefresh({
      getPrefs: () => current,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      refresh,
    });
    const publish = (): void => {
      for (const listener of listeners) listener();
    };

    current = { ...current, ai: { ...current.ai, enableCaption: true } };
    publish();
    expect(refresh).toHaveBeenCalledTimes(1);

    current = {
      ...current,
      ai: { ...current.ai, mediaUnderstandingMode: "gemma4" },
    };
    publish();
    current = {
      ...current,
      ai: { ...current.ai, mediaUnderstandingProvider: "lmstudio" },
    };
    publish();
    current = {
      ...current,
      ai: { ...current.ai, mediaUnderstandingModelId: "gemma4:e4b" },
    };
    publish();

    expect(refresh).toHaveBeenCalledTimes(4);
    unsubscribe();
    expect(listeners.size).toBe(0);
  });
});
