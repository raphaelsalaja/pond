import { describe, expect, it } from "vitest";
import type {
  PostRenderJob,
  PostRenderRequest,
  PostRenderResponse,
} from "./contract";
import { createPostRenderHost } from "./host-core";
import type { PostRenderLimits, PostRenderProcess } from "./host-core";

/** Models a utility process: answers when told to, and exits asynchronously when killed. */
class FakeWorker implements PostRenderProcess {
  readonly requests: Array<PostRenderRequest> = [];
  killed = false;
  private messageListener: ((response: PostRenderResponse) => void) | null =
    null;
  private exitListener: ((code: number) => void) | null = null;

  onMessage(listener: (response: PostRenderResponse) => void): void {
    this.messageListener = listener;
  }

  onExit(listener: (code: number) => void): void {
    this.exitListener = listener;
  }

  postMessage(request: PostRenderRequest): void {
    if (this.killed) throw new Error("posted to a killed worker");
    this.requests.push(request);
  }

  kill(): void {
    if (this.killed) return;
    this.killed = true;
    queueMicrotask(() => this.exitListener?.(0));
  }

  private lastId(): number {
    const request = this.requests.at(-1);
    if (!request) throw new Error("no request to answer");
    return request.id;
  }

  answer(): void {
    this.messageListener?.({
      id: this.lastId(),
      status: "rendered",
      png: new Uint8Array([1, 2, 3]),
      width: 550,
      height: 300,
      warnings: [],
    });
  }

  fail(status: "failed" | "unavailable", error: string): void {
    this.messageListener?.({ id: this.lastId(), status, error });
  }

  crash(code = 5): void {
    this.killed = true;
    this.exitListener?.(code);
  }
}

class ManualTimers {
  private timers = new Map<number, { run: () => void; ms: number }>();
  private nextId = 1;

  schedule = (run: () => void, ms: number): (() => void) => {
    const id = this.nextId++;
    this.timers.set(id, { run, ms });
    return () => this.timers.delete(id);
  };

  fire(ms: number): void {
    for (const [id, timer] of this.timers) {
      if (timer.ms !== ms) continue;
      this.timers.delete(id);
      timer.run();
    }
  }
}

const LIMITS: PostRenderLimits = {
  timeoutMs: 1000,
  recycleAfter: 3,
  idleMs: 5000,
  maxQueued: 2,
  maxConsecutiveFailures: 2,
};

const JOB: PostRenderJob = {
  source: "threads",
  post: {
    author: { name: "Alice", initials: "A" },
    text: [{ text: "hello" }],
    media: [],
    time: "1h",
    metrics: [],
  },
  options: { theme: "light" },
};

function setup(limits: Partial<PostRenderLimits> = {}) {
  const workers: Array<FakeWorker> = [];
  const warnings: Array<string> = [];
  const timers = new ManualTimers();
  const host = createPostRenderHost({
    spawn: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    warn: (message) => warnings.push(message),
    scheduleTimer: timers.schedule,
    limits: { ...LIMITS, ...limits },
  });
  const current = (): FakeWorker => {
    const worker = workers.at(-1);
    if (!worker) throw new Error("no worker spawned");
    return worker;
  };
  return { host, workers, warnings, timers, current };
}

describe("post render host", () => {
  it("renders in a worker and reuses it for the next post", async () => {
    const { host, workers, current } = setup();

    const first = host.render(JOB);
    current().answer();
    await expect(first).resolves.toMatchObject({ width: 550, height: 300 });
    expect(Buffer.isBuffer((await first)?.png)).toBe(true);

    const second = host.render(JOB);
    current().answer();
    await expect(second).resolves.not.toBeNull();
    expect(workers).toHaveLength(1);
  });

  it("sends one render at a time", async () => {
    const { host, current } = setup();

    const first = host.render(JOB);
    const second = host.render(JOB);
    expect(current().requests).toHaveLength(1);

    current().answer();
    await first;
    expect(current().requests).toHaveLength(2);
    current().answer();
    await expect(second).resolves.not.toBeNull();
  });

  it("replaces the worker after its render budget so wasm memory is released", async () => {
    const { host, workers, current } = setup({ recycleAfter: 2 });

    for (let index = 0; index < 3; index++) {
      const pending = host.render(JOB);
      current().answer();
      await pending;
    }

    expect(workers).toHaveLength(2);
    expect(workers[0]?.killed).toBe(true);
    expect(workers[1]?.killed).toBe(false);
  });

  it("kills a worker that stops answering and falls back", async () => {
    const { host, workers, timers } = setup();

    const pending = host.render(JOB);
    timers.fire(LIMITS.timeoutMs);

    await expect(pending).resolves.toBeNull();
    expect(workers[0]?.killed).toBe(true);
  });

  it("falls back when the worker crashes mid-render and starts a new one next time", async () => {
    const { host, workers, current } = setup();

    const pending = host.render(JOB);
    current().crash();
    await expect(pending).resolves.toBeNull();

    const next = host.render(JOB);
    current().answer();
    await expect(next).resolves.not.toBeNull();
    expect(workers).toHaveLength(2);
  });

  it("stops rendering after crashes in a row instead of retrying forever", async () => {
    const { host, workers, warnings, current } = setup();

    for (let index = 0; index < LIMITS.maxConsecutiveFailures; index++) {
      const pending = host.render(JOB);
      current().crash();
      await expect(pending).resolves.toBeNull();
    }

    await expect(host.render(JOB)).resolves.toBeNull();
    expect(workers).toHaveLength(LIMITS.maxConsecutiveFailures);
    expect(warnings.some((warning) => warning.includes("off until"))).toBe(
      true,
    );
  });

  it("forgives a crash once a later render succeeds", async () => {
    const { host, workers, current } = setup();

    for (let round = 0; round < 3; round++) {
      const crashed = host.render(JOB);
      current().crash();
      await crashed;
      const rendered = host.render(JOB);
      current().answer();
      await expect(rendered).resolves.not.toBeNull();
    }

    expect(workers).toHaveLength(4);
  });

  it("replaces the worker after a post fails without counting it as a crash", async () => {
    const { host, workers, current } = setup();

    for (let index = 0; index < 3; index++) {
      const pending = host.render(JOB);
      current().fail("failed", "unreachable");
      await expect(pending).resolves.toBeNull();
    }

    const pending = host.render(JOB);
    current().answer();
    await expect(pending).resolves.not.toBeNull();
    expect(workers).toHaveLength(4);
    expect(workers.slice(0, 3).every((worker) => worker.killed)).toBe(true);
  });

  it("turns off when the renderer cannot load", async () => {
    const { host, workers, current } = setup();

    const pending = host.render(JOB);
    const queued = host.render(JOB);
    current().fail("unavailable", "font missing");

    await expect(pending).resolves.toBeNull();
    await expect(queued).resolves.toBeNull();
    await expect(host.render(JOB)).resolves.toBeNull();
    expect(workers).toHaveLength(1);
  });

  it("falls back at once when the queue is full", async () => {
    const { host, current } = setup({ maxQueued: 1 });

    const running = host.render(JOB);
    const queued = host.render(JOB);
    await expect(host.render(JOB)).resolves.toBeNull();

    current().answer();
    await running;
    current().answer();
    await expect(queued).resolves.not.toBeNull();
  });

  it("stops an idle worker", async () => {
    const { host, workers, timers, current } = setup();

    const pending = host.render(JOB);
    current().answer();
    await pending;
    timers.fire(LIMITS.idleMs);

    expect(workers[0]?.killed).toBe(true);
    const next = host.render(JOB);
    current().answer();
    await expect(next).resolves.not.toBeNull();
    expect(workers).toHaveLength(2);
  });

  it("settles every render and kills the worker on dispose without waiting", async () => {
    const { host, workers } = setup();

    const running = host.render(JOB);
    const queued = host.render(JOB);
    host.dispose();

    await expect(running).resolves.toBeNull();
    await expect(queued).resolves.toBeNull();
    expect(workers[0]?.killed).toBe(true);
    await expect(host.render(JOB)).resolves.toBeNull();
  });

  it("falls back when the worker cannot start", async () => {
    const host = createPostRenderHost({
      spawn: () => {
        throw new Error("app not ready");
      },
      warn: () => {},
      limits: LIMITS,
    });

    await expect(host.render(JOB)).resolves.toBeNull();
  });
});
