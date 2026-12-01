import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ReviewQueue } from "@/features/library/lib/review-queue";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { inboxReview, useInboxReview } from "./inbox-review";

let host: HTMLDivElement;
let root: Root;
/** Every queue the Inbox showed, newest last. */
const renders: Array<ReviewQueue | null> = [];
let pageIds: Array<string> = [];
const pending: Array<() => void> = [];

function addInboxSave(id: string) {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      title: id,
      source: "local",
      url: `https://example.test/${id}`,
    }),
  );
  if (!save) throw new Error("Invalid Save fixture");
  pool.upsert({ ...save, inboxState: "review" });
}

function Probe({
  onRender,
}: {
  onRender: (queue: ReviewQueue | null) => void;
}) {
  onRender(useInboxReview());
  return null;
}

function latest(): ReviewQueue | null {
  return renders.at(-1) ?? null;
}

/** Answers every queue query only when the test releases it, so the moment before the answer can be checked. */
function answerQueries() {
  bridge.use({
    query: {
      "saves.queryPage": () =>
        new Promise((resolve) => {
          const ids = [...pageIds];
          pending.push(() =>
            resolve({
              ids,
              total: ids.length,
              nextCursor: null,
              libraryId: "library",
              revision: 0,
            }),
          );
        }),
    },
  });
}

async function release() {
  await act(async () => {
    for (const answer of pending.splice(0)) answer();
  });
}

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  answerQueries();
  for (const id of ["a", "b", "c"]) addInboxSave(id);
  pageIds = ["a", "b", "c"];
  await act(async () =>
    root.render(<Probe onRender={(queue) => renders.push(queue)} />),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  inboxReview.exit();
  pool.clear();
  pending.length = 0;
  renders.length = 0;
});

it("reopens on the last queue before the query answers, without Saves that left the Inbox", async () => {
  const first = act(async () => inboxReview.start("review"));
  await release();
  await first;
  expect(latest()?.ids).toEqual(["a", "b", "c"]);

  act(() => inboxReview.exit());
  expect(latest()).toBeNull();

  const save = pool.get("b");
  if (save) pool.upsert({ ...save, inboxState: null });
  pageIds = ["a", "c", "d"];
  addInboxSave("d");

  let reopened: Promise<void> = Promise.resolve();
  act(() => {
    reopened = inboxReview.start("review");
  });
  expect(latest()?.ids).toEqual(["a", "c"]);

  await release();
  await act(async () => reopened);
  expect(latest()?.ids).toEqual(["a", "c", "d"]);
});

it("keeps the reopened queue once review has moved on it", async () => {
  const first = act(async () => inboxReview.start("review"));
  await release();
  await first;
  act(() => inboxReview.exit());

  pageIds = ["a", "b", "c", "d"];
  addInboxSave("d");
  let reopened: Promise<void> = Promise.resolve();
  act(() => {
    reopened = inboxReview.start("review");
  });
  act(() => inboxReview.advance("skip"));

  await release();
  await act(async () => reopened);
  expect(latest()?.ids).toEqual(["a", "b", "c"]);
  expect(latest()?.index).toBe(1);
});
