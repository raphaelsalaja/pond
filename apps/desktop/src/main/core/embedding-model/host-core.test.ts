import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  EmbeddingInput,
  EmbeddingRequest,
  EmbeddingResponse,
} from "./contract";
import { openModelProcess } from "./host-core";
import type { EmbeddingProcess } from "./host-core";

const ROOT = "/models/test";

function typed(text: string): EmbeddingInput {
  return { kind: "text", text };
}

/** A model process that answers with the length of each text. The text `fatal` ends the process, and `stuck` is never answered. */
function processes(opens: (started: number) => boolean = () => true) {
  const requests: Array<EmbeddingRequest> = [];
  let started = 0;
  let killed = 0;
  function spawn(): EmbeddingProcess {
    started += 1;
    const works = opens(started);
    let answer: ((response: EmbeddingResponse) => void) | null = null;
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
});
