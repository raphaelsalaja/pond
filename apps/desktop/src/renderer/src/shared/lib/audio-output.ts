/** About 10 ms of 8 kHz mono silence. */
const SILENT_FRAMES = 80;
const SILENT_RATE = 8000;
const WAV_HEADER_BYTES = 44;
/** A device that never answers must not hold every later sound. */
const OPEN_TIMEOUT_MS = 1000;

/** The part of an `HTMLAudioElement` that opening the device uses. */
export interface AudioOutputElement {
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
}

export function silentWav(): Blob {
  const bytes = SILENT_FRAMES * 2;
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + bytes));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };
  text(0, "RIFF");
  view.setUint32(4, WAV_HEADER_BYTES - 8 + bytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SILENT_RATE, true);
  view.setUint32(28, SILENT_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  return new Blob([view.buffer], { type: "audio/wav" });
}

/**
 * Plays a silent clip, so Chromium opens the output device off the main thread, then lets the decoder go.
 * @remarks Never rejects: if the clip cannot play, the AudioContext opens the device itself, as before.
 */
export async function openAudioOutput(
  element: AudioOutputElement,
  timeoutMs = OPEN_TIMEOUT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      element.play(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    /** The AudioContext then opens the device on the main thread. */
  } finally {
    clearTimeout(timer);
    element.pause();
    element.removeAttribute("src");
    element.load();
  }
}

/**
 * `new AudioContext()` opens the output device synchronously, holding the main thread for about 130 ms.
 * Opening it first, once, makes every context after it ready in about 1 ms.
 */
export function afterOutputOpens<T>(
  open: () => Promise<void>,
  create: () => Promise<T>,
): () => Promise<T> {
  let opened: Promise<void> | null = null;
  return () => {
    opened ??= open();
    return opened.then(create);
  };
}
