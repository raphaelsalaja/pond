import { PrefsSchema } from "@pond/schema";
import type { ExcerptMediaInput } from "@shared/excerpt-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markClip } from "@/features/saves/components/viewers/clip-tools";
import { normalise } from "@/features/saves/lib/reconcile";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { AudioViewer } from "./";

describe("marking a clip", () => {
  it("starts on the first mark and ends on the second, either way round", () => {
    expect(markClip(null, 12)).toEqual({ pending: 12, range: null });
    expect(markClip(12, 30)).toEqual({ pending: null, range: [12, 30] });
    expect(markClip(30, 12)).toEqual({ pending: null, range: [12, 30] });
  });

  it("drops a clip too short to be meant", () => {
    expect(markClip(12, 12.05)).toEqual({ pending: null, range: null });
  });
});

/** Ten seconds of silence, as a WAV file. */
function silence(): string {
  const rate = 8000;
  const samples = rate * 10;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(at + index, value.codePointAt(index) ?? 0);
    }
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1) {
    view.setUint8(44 + index, 128);
  }
  return URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" }));
}

/** Lets one frame pass, so a per-frame check runs. */
function nextFrame() {
  return act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

describe("audio clips", () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: Array<ExcerptMediaInput> = [];

  beforeEach(() => {
    sent.length = 0;
    bridge.use({
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({}),
        "saves.setAudioAnalysis": () => ({ ok: true }),
        "excerpts.createMedia": (input) => {
          sent.push(input);
          return { ok: false, error: "Not in this test" };
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("keeps the clip marked at the playhead as an Excerpt", async () => {
    const save = normalise(
      wireSave({
        id: "song",
        files: [
          {
            kind: "original",
            path: "song.mp3",
            sha256: "abc",
            size: 1,
            mimeType: "audio/mpeg",
          },
        ],
      }),
    );
    const file = save?.files[0];
    if (!save || !file) throw new Error("Missing audio fixture");
    await act(async () => {
      root.render(
        <AudioViewer save={save} file={file} fileIndex={0} url={silence()} />,
      );
    });
    const audio = host.querySelector("audio");
    if (!audio) throw new Error("No audio element");
    let time = 0;
    Object.defineProperty(audio, "currentTime", {
      configurable: true,
      get: () => time,
      set: (next: number) => {
        time = next;
      },
    });
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

    expect(button("Make Excerpt")?.disabled).toBe(true);
    time = 4;
    await act(async () => button("Mark Clip Start")?.click());
    time = 9.5;
    await act(async () => button("Mark Clip End")?.click());
    expect(button("Loop")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => button("Make Excerpt")?.click());
    expect(sent).toEqual([
      {
        kind: "time-span",
        sourceId: "song",
        asset: "song.mp3",
        start: 4,
        end: 9.5,
      },
    ]);

    /** While playing, the playhead stays inside the clip at both ends. */
    await act(async () => audio.dispatchEvent(new Event("play")));
    time = 9.6;
    await nextFrame();
    expect(time).toBe(4);
    time = 1;
    await nextFrame();
    expect(time).toBe(4);
    time = 6;
    await nextFrame();
    expect(time).toBe(6);
    await act(async () => audio.dispatchEvent(new Event("pause")));

    await act(async () => button("Loop")?.click());
    expect(button("Make Excerpt")?.disabled).toBe(true);
  });
});
