import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  EmbeddingInput,
  EmbeddingMessage,
  EmbeddingRequest,
  EncoderDevice,
} from "./contract";
import { encoderDeviceLog, openModelProcess } from "./host-core";
import type { EmbeddingProcess } from "./host-core";

const ROOT = "/models/test";

const ON_CPU: EncoderDevice = {
  encoder: "vision",
  device: "cpu",
  cause: "no adapter",
};

function typed(text: string): EmbeddingInput {
  return { kind: "text", text };
}

/** A model process that answers with the length of each text. The text `fatal` ends the process, `stuck` is never answered, and `picture` opens the vision encoder on the CPU first. */
function processes(opens: (started: number) => boolean = () => true) {
  const requests: Array<EmbeddingRequest> = [];
  let started = 0;
  let killed = 0;
  function spawn(): EmbeddingProcess {
    started += 1;
    const works = opens(started);
    let answer: ((message: EmbeddingMessage) => void) | null = null;
    let exit: ((code: number) => void) | null = null;
    return {
      onMessage: (listener) => {
        answer = listener;
      },
      onExit: (listener) => {
        exit = listener;
      },
      postMessage: (request) => {
        requests.push(request);
        const { id, input } = request;
        const text = input?.kind === "text" ? input.text : "";
        queueMicrotask(() => {
          if (text === "stuck") return;
          if (text === "picture") answer?.(ON_CPU);
          if (text === "fatal") exit?.(5);
          else if (works) answer?.({ id, ok: true, vector: [text.length] });
          else answer?.({ id, ok: false, error: "damaged file" });
        });
      },
      kill: () => {
        killed += 1;
        exit?.(0);
      },
    };
  }
  return {
    spawn,
    requests,
    counts: () => ({ started, killed }),
  };
}

describe("the search model's process", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens the model once and answers each text with its own vector", async () => {
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    await expect(
      Promise.all(["a", "four", "me"].map((text) => model.embed(typed(text)))),
    ).resolves.toEqual([[1], [4], [2]]);
    expect(host.counts().started).toBe(1);
    expect(host.requests[0]).toEqual({ id: 1, root: ROOT, input: null });
  });

  it("fails to open with the model's own error, and leaves no process behind", async () => {
    const host = processes(() => false);
    await expect(openModelProcess(host.spawn, ROOT)).rejects.toThrow(
      "damaged file",
    );
    expect(host.counts()).toEqual({ started: 1, killed: 1 });
  });

  it("rejects what was waiting when the process ends, then starts another", async () => {
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    await expect(
      Promise.allSettled([
        model.embed(typed("fatal")),
        model.embed(typed("later")),
      ]),
    ).resolves.toMatchObject([{ status: "rejected" }, { status: "rejected" }]);
    await expect(model.embed(typed("again"))).resolves.toEqual([5]);
    expect(host.counts().started).toBe(2);
  });

  it("rejects what was waiting when the model closes, and stays closed", async () => {
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    const waiting = expect(model.embed(typed("late"))).rejects.toThrow("ended");
    await model.dispose();
    await waiting;
    await expect(model.embed(typed("closed"))).rejects.toThrow("closed");
    expect(host.counts()).toEqual({ started: 1, killed: 1 });
  });

  it("ends a process that stops answering, so the next input gets a new one", async () => {
    vi.useFakeTimers();
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    const waiting = expect(model.embed(typed("stuck"))).rejects.toThrow(
      "ended",
    );
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await waiting;
    await expect(model.embed(typed("again"))).resolves.toEqual([5]);
    expect(host.counts()).toEqual({ started: 2, killed: 1 });
  });

  it("keeps a process that was only silent because the computer slept", async () => {
    vi.useFakeTimers();
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    const waiting = expect(model.embed(typed("stuck"))).rejects.toThrow(
      "ended",
    );
    /** Waking up runs each timer that came due in the meantime once. */
    vi.setSystemTime(Date.now() + 8 * 60 * 60_000);
    vi.advanceTimersToNextTimer();
    expect(host.counts().killed).toBe(0);
    await model.dispose();
    await waiting;
  });

  it("leaves an idle process alone", async () => {
    vi.useFakeTimers();
    const host = processes();
    const model = await openModelProcess(host.spawn, ROOT);
    await model.embed(typed("one"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(host.counts().killed).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes on where an encoder opened, and still answers the input", async () => {
    const host = processes();
    const opened: Array<EncoderDevice> = [];
    const model = await openModelProcess(host.spawn, ROOT, (device) =>
      opened.push(device),
    );
    await expect(model.embed(typed("picture"))).resolves.toEqual([7]);
    expect(opened).toEqual([ON_CPU]);
  });
});

describe("encoderDeviceLog", () => {
  it("says where each encoder runs once, however often it opens", () => {
    const info = vi.fn();
    const warn = vi.fn();
    const opened = encoderDeviceLog({ info, warn });
    for (let times = 0; times < 3; times += 1) {
      opened({ encoder: "vision", device: "gpu" });
      opened({ encoder: "audio", device: "cpu", cause: "no adapter" });
    }
    expect(info).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      encoder: "vision",
      device: "gpu",
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      encoder: "audio",
      device: "cpu",
      cause: "no adapter",
    });
  });

  it("warns when an encoder that ran on the GPU falls back to the CPU", () => {
    const info = vi.fn();
    const warn = vi.fn();
    const opened = encoderDeviceLog({ info, warn });
    opened({ encoder: "vision", device: "gpu" });
    opened(ON_CPU);
    opened({ encoder: "vision", device: "gpu" });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), ON_CPU);
    expect(info).toHaveBeenCalledTimes(2);
  });
});
