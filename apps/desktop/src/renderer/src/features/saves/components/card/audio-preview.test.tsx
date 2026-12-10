import { PrefsSchema } from "@pond/schema";
import { Tooltip } from "@pond/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LibraryGridProvider } from "@/features/saves/components/card/context";
import { savesStore } from "@/features/saves/pool";
import type { Save, SaveFile } from "@/features/saves/types";
import { loadPrefs } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { SaveCard } from "./";

const SLOT = { width: 200, height: 240, previewHeight: 180, top: 0, left: 0 };

const CALLBACKS = {
  onClick: () => {},
  onAuxClick: () => {},
  onDoubleClick: () => {},
};

function file(kind: string, path: string, mimeType: string): SaveFile {
  return { kind, path, mimeType, sha256: "abcdef1234567890", size: 10 };
}

function audioSave(id: string): Save {
  return {
    id,
    source: "local",
    sourceId: id,
    url: "",
    title: id,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: "audio",
    files: [file("audio", "sound.ogg", "audio/ogg")],
    tags: [],
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
    status: "complete",
    tasks: [],
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () =>
        PrefsSchema.parse({
          viewer: { hoverVideo: true, thumbnailBehavior: "scrub" },
        }),
    },
  });
  await loadPrefs();
  const save = audioSave("audio");
  savesStore.setState((state) => ({
    ...state,
    byId: new Map([[save.id, save]]),
    sorted: [save],
    revision: state.revision + 1,
  }));
  vi.spyOn(HTMLMediaElement.prototype, "play");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const client = new QueryClient();
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Tooltip.Provider>
          <LibraryGridProvider callbacks={CALLBACKS} multiSelectActive={false}>
            <SaveCard id={save.id} view="grid" slot={SLOT} />
          </LibraryGridProvider>
        </Tooltip.Provider>
      </QueryClientProvider>,
    ),
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function card(): HTMLElement {
  const element = host.querySelector<HTMLElement>('[data-save-id="audio"]');
  if (!element) throw new Error("Missing audio card");
  return element;
}

async function dispatch(type: string): Promise<void> {
  await act(async () => {
    card().dispatchEvent(new MouseEvent(type, { bubbles: true }));
  });
}

it("waits for the pointer to rest before playing an audio preview", async () => {
  await dispatch("mouseover");
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();

  await act(async () => {
    vi.runOnlyPendingTimers();
  });
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
});

it("never plays an audio preview the pointer only passes over", async () => {
  await dispatch("mouseover");
  await act(async () => {
    vi.advanceTimersByTime(200);
  });
  await dispatch("mouseout");
  await act(async () => {
    vi.runAllTimers();
  });

  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
});
