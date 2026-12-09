import type { Save } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import { repairPendingPostCardMediaWithPorts } from "./finalize";

type RepairSave = Pick<Save, "id" | "rawJson">;

function rawJson(
  postCardMediaPending?: RawJson["postCardMediaPending"],
): RawJson {
  const raw: RawJson = {
    extractorId: "test",
    extractedAt: "2026-12-07T22:41:00.000Z",
    capture: {
      id: "9",
      source: "threads",
      url: "https://www.threads.net/@alice/post/abc",
      description: "A post",
      media: [],
    },
  };
  if (postCardMediaPending) raw.postCardMediaPending = postCardMediaPending;
  return raw;
}

describe("repairPendingPostCardMedia", () => {
  it("force-renders a structured card whose media was missing and returns the refreshed save", async () => {
    const initial: RepairSave = {
      id: "save-1",
      rawJson: rawJson({
        at: "2026-12-07T22:41:10.000Z",
        urls: ["https://cdn.example.test/image-1.jpg"],
      }),
    };
    const repaired: RepairSave = { id: "save-1", rawJson: rawJson() };
    const captureCalls: Array<{
      id: string;
      nativeOnly?: boolean;
      force?: boolean;
    }> = [];

    const result = await repairPendingPostCardMediaWithPorts(initial, {
      readSave: async () => repaired,
      runCaptureTweet: async (id, opts) => {
        captureCalls.push({ id, ...opts });
      },
    });

    expect(captureCalls).toEqual([
      { id: "save-1", nativeOnly: true, force: true },
    ]);
    expect(result).toBe(repaired);
  });

  it("leaves a card whose media inlined completely untouched", async () => {
    const initial: RepairSave = { id: "save-1", rawJson: rawJson() };
    let captureCalls = 0;

    const result = await repairPendingPostCardMediaWithPorts(initial, {
      readSave: async () => initial,
      runCaptureTweet: async () => {
        captureCalls += 1;
      },
    });

    expect(captureCalls).toBe(0);
    expect(result).toBe(initial);
  });
});
