import { describe, expect, it } from "vitest";
import type { AudioOutputElement } from "./audio-output";
import { afterOutputOpens, openAudioOutput, silentWav } from "./audio-output";

function recordingElement(play: () => Promise<void>) {
  const calls: Array<string> = [];
  const element: AudioOutputElement = {
    play: () => {
      calls.push("play");
      return play();
    },
    pause: () => {
      calls.push("pause");
    },
    load: () => {
      calls.push("load");
    },
    removeAttribute: (name) => {
      calls.push(`remove ${name}`);
    },
  };
  return { calls, element };
}

describe("afterOutputOpens", () => {
  it("creates the context only once the device is open", async () => {
    const order: Array<string> = [];
    const device = Promise.withResolvers<void>();
    const ready = afterOutputOpens(
      () => {
        order.push("open");
        return device.promise;
      },
      async () => {
        order.push("context");
        return "context";
      },
    );

    const first = ready();
    await Promise.resolve();
    expect(order).toEqual(["open"]);

    device.resolve();
    await expect(first).resolves.toBe("context");
    expect(order).toEqual(["open", "context"]);
  });

  it("opens the device once for every context after it", async () => {
    let opens = 0;
    let contexts = 0;
    const ready = afterOutputOpens(
      async () => {
        opens += 1;
      },
      async () => {
        contexts += 1;
        return contexts;
      },
    );

    await ready();
    await ready();
    await ready();
    expect({ opens, contexts }).toEqual({ opens: 1, contexts: 3 });
  });
});

describe("openAudioOutput", () => {
  it("plays the clip, then releases the decoder", async () => {
    const { calls, element } = recordingElement(async () => {});
    await openAudioOutput(element);
    expect(calls).toEqual(["play", "pause", "remove src", "load"]);
  });

  it("still resolves when the clip cannot play", async () => {
    const { calls, element } = recordingElement(() =>
      Promise.reject(new Error("NotAllowedError")),
    );
    await expect(openAudioOutput(element)).resolves.toBeUndefined();
    expect(calls).toEqual(["play", "pause", "remove src", "load"]);
  });

  it("gives up on a device that never answers", async () => {
    const { calls, element } = recordingElement(
      () => new Promise<void>(() => {}),
    );
    await expect(openAudioOutput(element, 1)).resolves.toBeUndefined();
    expect(calls).toEqual(["play", "pause", "remove src", "load"]);
  });
});

describe("silentWav", () => {
  it("is a 10 ms mono 16-bit PCM WAV of silence", async () => {
    const blob = silentWav();
    const view = new DataView(await blob.arrayBuffer());
    const text = (offset: number, length: number) =>
      String.fromCharCode(
        ...Array.from({ length }, (_, i) => view.getUint8(offset + i)),
      );

    expect(blob.type).toBe("audio/wav");
    expect(text(0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(view.byteLength - 8);
    expect(text(8, 4)).toBe("WAVE");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    const rate = view.getUint32(24, true);
    expect(view.getUint32(28, true)).toBe(rate * 2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(text(36, 4)).toBe("data");
    const samples = view.getUint32(40, true) / 2;
    expect(samples / rate).toBeCloseTo(0.01);
    for (let offset = 44; offset < view.byteLength; offset += 2) {
      expect(view.getInt16(offset, true)).toBe(0);
    }
  });
});
