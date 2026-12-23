import { describe, expect, it } from "vitest";
import {
  createListWalk,
  noteWalkAnswer,
  runListWalk,
  walkTurnedAway,
  withKnownEnd,
  withSourceTaskLease,
} from "./source-admission";

describe("a list walk's own answers", () => {
  it("leaves out a queued post that was refused while it ran", async () => {
    await runListWalk(createListWalk(false), async () => {
      noteWalkAnswer(200);
      withSourceTaskLease("post", () => noteWalkAnswer(403));
      expect(walkTurnedAway()).toBe(false);
      noteWalkAnswer(403);
      expect(walkTurnedAway()).toBe(true);
    });
  });

  it("leaves out what answers after it ended", async () => {
    const walk = createListWalk(false);
    const ended = Promise.withResolvers<void>();
    const late = await runListWalk(walk, async () => {
      noteWalkAnswer(200);
      return { answered: ended.promise.then(() => noteWalkAnswer(403)) };
    });
    ended.resolve();
    await late.answered;
    expect(walk.answer).toBe(200);
  });
});

describe("a list's end", () => {
  const some = { ok: true, reachedEnd: true, entries: [{ id: "a" }] } as const;
  const none = { ok: true, reachedEnd: true, entries: [] } as const;
  const failed = { ok: false, reason: "timeout" };

  it.each([
    ["an answered page", 200, false, some, some],
    ["an answered, empty list", 200, false, none, none],
    [
      "posts read before a drop",
      null,
      false,
      some,
      { ...some, reachedEnd: false },
    ],
    ["the first posts again in a continued walk", null, true, some, failed],
    ["nothing after a drop", null, false, none, failed],
    ["nothing after an error", 500, false, none, failed],
    ["posts read before an error", 500, false, some, some],
    ["a walk that sent nothing", undefined, false, none, none],
  ])("handles %s", async (_, answer, continued, result, expected) => {
    const walk = createListWalk(continued);
    walk.answer = answer;
    await runListWalk(walk, async () => {
      expect(withKnownEnd<typeof some | typeof none>(result)).toEqual(expected);
    });
  });
});
