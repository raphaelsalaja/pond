import { expect, it } from "vitest";
import { createOverlayTransport } from "./overlay";
import type { OverlayMessage } from "./overlay";

function message(status: "sending" | "offline"): OverlayMessage {
  return {
    request: {
      view: "toast",
      toast: { id: "capture-1", status, title: "Twitter bookmark" },
    },
    appearance: { theme: null, mode: null },
  };
}

type SendBehavior = (call: number) => Promise<boolean>;
type InjectBehavior = () => Promise<void>;

function setup(
  sendBehavior: SendBehavior = async () => true,
  injectBehavior: InjectBehavior = async () => {},
) {
  const sent: Array<{ message: OverlayMessage; tabId: number }> = [];
  const injected: Array<number> = [];
  const transport = createOverlayTransport({
    send: async (msg, tabId) => {
      sent.push({ message: msg, tabId });
      return sendBehavior(sent.length);
    },
    inject: async (tabId) => {
      injected.push(tabId);
      await injectBehavior();
    },
    sleep: () => Promise.resolve(),
  });
  return { transport, sent, injected };
}

function statuses(sent: ReturnType<typeof setup>["sent"]) {
  return sent.map(({ message: msg }) =>
    msg.request.view === "toast" ? msg.request.toast.status : msg.request.view,
  );
}

it("delivers without injecting when the overlay already answers", async () => {
  const { transport, injected } = setup();

  await expect(transport.show(1, async () => message("sending"))).resolves.toBe(
    true,
  );
  expect(injected).toEqual([]);
});

it("injects once and retries until the listener answers", async () => {
  const { transport, sent, injected } = setup(async (call) => {
    if (call < 3) throw new Error("listener not ready");
    return true;
  });

  await expect(transport.show(1, async () => message("sending"))).resolves.toBe(
    true,
  );
  expect(injected).toEqual([1]);
  expect(sent).toHaveLength(3);
});

it("injects once when captures race on a cold page", async () => {
  const { transport, injected } = setup(async (call) => {
    if (call === 1) throw new Error("no receiver");
    return true;
  });

  const [first, second] = await Promise.all([
    transport.show(1, async () => message("sending")),
    transport.show(1, async () => message("offline")),
  ]);
  expect(first).toBe(true);
  expect(second).toBe(true);
  expect(injected).toEqual([1]);
});

it("keeps same-tab messages in call order while their payloads prepare", async () => {
  const { transport, sent } = setup();
  let releaseFirst: ((value: OverlayMessage) => void) | undefined;
  const firstPayload = new Promise<OverlayMessage>((resolve) => {
    releaseFirst = resolve;
  });

  const first = transport.show(1, () => firstPayload);
  const second = transport.show(1, async () => message("offline"));
  releaseFirst?.(message("sending"));
  await Promise.all([first, second]);

  expect(statuses(sent)).toEqual(["sending", "offline"]);
});

it("does not make one tab wait for another", async () => {
  const { transport } = setup();
  let releaseFirst: ((value: OverlayMessage) => void) | undefined;
  const firstPayload = new Promise<OverlayMessage>((resolve) => {
    releaseFirst = resolve;
  });

  const first = transport.show(1, () => firstPayload);
  await expect(transport.show(2, async () => message("sending"))).resolves.toBe(
    true,
  );
  releaseFirst?.(message("sending"));
  await expect(first).resolves.toBe(true);
});

it("falls back when the page refuses the script", async () => {
  const { transport } = setup(
    async () => {
      throw new Error("no receiver");
    },
    async () => {
      throw new Error("cannot script");
    },
  );

  await expect(transport.show(1, async () => message("sending"))).resolves.toBe(
    false,
  );
});
