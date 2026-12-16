import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, Profiler } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { inboxReview } from "@/features/library/state/inbox-review";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { InboxList } from "./index";

const ids = Array.from({ length: 120 }, (_, at) => `save-${at}`);

let host: HTMLDivElement;
let root: Root;

function rows(): Array<string | undefined> {
  return [...host.querySelectorAll<HTMLElement>("[data-inbox]")].map(
    (row) => row.dataset.saveId,
  );
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  bridge.use({
    query: {
      "saves.queryPage": () => ({
        ids,
        total: ids.length,
        nextCursor: null,
        libraryId: "library",
        revision: 0,
      }),
      "notifications.list": () => [],
      "libraryHealth.overview": () => ({
        check: null,
        job: null,
        media: {
          state: "idle",
          prepared: 0,
          remaining: 0,
          currentTitle: null,
          pauseReason: null,
          lastError: null,
          pendingPosters: 0,
          activeSaveIds: [],
          discovering: false,
          failures: [],
        },
        missingVideos: [],
        missingMedia: [],
      }),
    },
  });
  for (const id of ids) {
    const save = normalise(
      SavePatchSchema.parse({
        id,
        title: id,
        source: "local",
        url: `https://example.test/${id}`,
        files: [],
      }),
    );
    if (!save) throw new Error("Invalid Save fixture");
    pool.upsert({ ...save, inboxState: "review" });
  }
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  inboxReview.exit();
  pool.clear();
});

it("draws the first rows of a long Inbox before the rest", async () => {
  const counts: Array<number> = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    await inboxReview.start("review");
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Profiler id="inbox" onRender={() => counts.push(rows().length)}>
          <InboxList />
        </Profiler>
      </QueryClientProvider>,
    );
  });
  expect(counts[0]).toBe(50);
  expect(rows()).toEqual(ids);
});
