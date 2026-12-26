import { describe, expect, it, vi } from "vitest";
import { createEncoderSlot } from "./encoder-slot";

type Name = "vision" | "audio";

class LoggedEncoder {
  constructor(
    private readonly name: Name,
    private readonly log: Array<string>,
  ) {
    log.push(`open ${name}`);
  }

  async dispose(): Promise<void> {
    this.log.push(`close ${this.name}`);
  }
}

function slotWithLog(failures = 0) {
  const log: Array<string> = [];
  let left = failures;
  const slot = createEncoderSlot(async (name: Name) => {
    if (left > 0) {
      left -= 1;
      throw new Error("no memory");
    }
    return new LoggedEncoder(name, log);
  });
  return { log, slot };
}

describe("createEncoderSlot", () => {
  it("keeps an encoder open and closes it before opening the other", async () => {
    const { log, slot } = slotWithLog();
    await slot.use("vision", async () => undefined);
    await slot.use("vision", async () => undefined);
    await slot.use("audio", async () => undefined);
    await slot.dispose();
    expect(log).toEqual([
      "open vision",
      "close vision",
      "open audio",
      "close audio",
    ]);
  });

  it("never closes an encoder that is still working", async () => {
    const { log, slot } = slotWithLog();
    const work = Promise.withResolvers<void>();
    const picture = slot.use("vision", async () => {
      await work.promise;
      log.push("picture done");
    });
    const sound = slot.use("audio", async () => undefined);
    await vi.waitFor(() => expect(log).toEqual(["open vision"]));
    work.resolve();
    await Promise.all([picture, sound]);
    expect(log).toEqual([
      "open vision",
      "picture done",
      "close vision",
      "open audio",
    ]);
  });

  it("opens an encoder again after it failed to open", async () => {
    const { slot } = slotWithLog(1);
    await expect(slot.use("vision", async () => 1)).rejects.toThrow(
      "no memory",
    );
    await expect(slot.use("vision", async () => 2)).resolves.toBe(2);
  });
});
