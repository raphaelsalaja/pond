import { describe, expect, it } from "vitest";
import { hostModel } from "./connection";
import type { ModelProcess } from "./connection";
import type { ModelProcessRequest, ModelProcessResponse } from "./contract";

type Body = { type: "open" } | { type: "ask"; text: string };
type Request = ModelProcessRequest<Body>;
type Response = ModelProcessResponse<string>;

/** Models a utility process: opening is answered at once, and questions are answered when told to. */
class FakeProcess implements ModelProcess<Body, string> {
  readonly requests: Array<Request> = [];
  killed = false;
  private listeners: Array<(response: Response | null) => void> = [];
  private exits: Array<(code: number) => void> = [];

  constructor(private readonly opens: boolean) {}

  onMessage(listener: (response: Response | null) => void): void {
    this.listeners.push(listener);
  }

  onExit(listener: (code: number) => void): void {
    this.exits.push(listener);
  }

  postMessage(request: Request): void {
    this.requests.push(request);
    if (request.type === "ask") return;
    const { id } = request;
    queueMicrotask(() =>
      this.send(
        this.opens
          ? { id, ok: true, result: "" }
          : { id, ok: false, error: "damaged weights" },
      ),
    );
  }

  kill(): void {
    this.killed = true;
  }

  crash(): void {
    for (const listener of this.exits) listener(11);
  }

  send(response: Response | null): void {
    for (const listener of this.listeners) listener(response);
  }

  answer(text: string, result: string): void {
    const request = this.requests.find(
      (sent) => sent.type === "ask" && sent.text === text,
    );
    if (!request) throw new Error(`nobody asked "${text}"`);
    this.send({ id: request.id, ok: true, result });
  }
}

function harness({ opens = true } = {}) {
  const processes: Array<FakeProcess> = [];
  let stuck: (() => void) | null = null;
  return {
    processes,
    latest() {
      const process = processes.at(-1);
      if (!process) throw new Error("no process was started");
      return process;
    },
    timeOut: () => stuck?.(),
    waiting: () => stuck !== null,
    open: () =>
      hostModel<Body, string>(
        {
          label: "test-model",
          spawn: () => {
            const process = new FakeProcess(opens);
            processes.push(process);
            return process;
          },
          schedule: (run) => {
            stuck = run;
            return () => {
              if (stuck === run) stuck = null;
            };
          },
        },
        { type: "open" },
      ),
  };
}

const ask = (text: string): Body => ({ type: "ask", text });

/** Lets the host's awaits run until it has posted its request. */
const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

describe("model process", () => {
  it("answers side by side from one process, and ends it when released", async () => {
    const { open, latest, processes, waiting } = harness();
    const model = await open();
    const [slow, quick] = [
      model.request(ask("slow")),
      model.request(ask("quick")),
    ];
    await settle();
    latest().answer("quick", "first");
    await expect(quick).resolves.toBe("first");
    expect(waiting()).toBe(true);
    latest().answer("slow", "second");
    await expect(slow).resolves.toBe("second");
    expect(waiting()).toBe(false);
    expect(latest().killed).toBe(false);

    await model.dispose();
    expect(latest().killed).toBe(true);
    await expect(model.request(ask("late"))).rejects.toThrow("was released");
    expect(processes).toHaveLength(1);
  });

  it("fails what a crash interrupted, then starts one new process for later requests", async () => {
    const { open, latest, processes } = harness();
    const model = await open();
    const interrupted = model.request(ask("a"));
    await settle();
    latest().crash();
    await expect(interrupted).rejects.toThrow("exited with code 11");

    const later = [model.request(ask("b")), model.request(ask("c"))];
    await settle();
    expect(processes).toHaveLength(2);
    latest().answer("b", "B");
    latest().answer("c", "C");
    await expect(Promise.all(later)).resolves.toEqual(["B", "C"]);
  });

  it.each([
    {
      reason: "stopped answering",
      fail: (h: ReturnType<typeof harness>) => h.timeOut(),
    },
    {
      reason: "malformed answer",
      fail: (h: ReturnType<typeof harness>) => h.latest().send(null),
    },
  ])("ends a process that $reason", async ({ reason, fail }) => {
    const h = harness();
    const model = await h.open();
    const waiting = model.request(ask("a"));
    await settle();
    fail(h);

    await expect(waiting).rejects.toThrow(reason);
    expect(h.latest().killed).toBe(true);
  });

  it("ends the process when the model doesn't open", async () => {
    const { open, latest } = harness({ opens: false });

    await expect(open()).rejects.toThrow("damaged weights");
    expect(latest().killed).toBe(true);
  });
});
