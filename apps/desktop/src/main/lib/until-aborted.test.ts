import { describe, expect, it } from "vitest";
import { untilAborted } from "./until-aborted";

describe("untilAborted", () => {
  it("hands back the work's result or failure", async () => {
    const { signal } = new AbortController();
    expect(await untilAborted(Promise.resolve(1), signal)).toBe(1);
    expect(await untilAborted(Promise.resolve(2), undefined)).toBe(2);
    await expect(
      untilAborted(Promise.reject(new Error("broke")), signal),
    ).rejects.toThrow("broke");
  });

  it("gives up on work that never settles, with the abort's reason", async () => {
    const controller = new AbortController();
    const waiting = untilAborted(new Promise(() => {}), controller.signal);
    controller.abort(new Error("switching"));
    await expect(waiting).rejects.toThrow("switching");
    await expect(
      untilAborted(new Promise(() => {}), controller.signal),
    ).rejects.toThrow("switching");
  });
});
