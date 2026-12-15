import { describe, expect, it } from "vitest";
import type { Save } from "@/features/saves/types";
import {
  defaultDownloadFilters,
  downloadFiltersActive,
  historyToDownloadRow,
  matchesDownloadFilters,
  mergeDownloadRows,
  mergeNewestHistory,
  projectLiveDownloads,
  showsCompletedDownloads,
  statusBucket,
} from "./downloads";
import type { HistoryPage, StatusFilter } from "./downloads";

function save(partial: Partial<Save> & Pick<Save, "id" | "status">): Save {
  return {
    source: "twitter",
    sourceId: partial.id,
    url: `https://x.com/i/web/status/${partial.id}`,
    title: partial.title ?? null,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: null,
    files: [],
    tags: [],
    savedAt: 0,
    createdAt: 0,
    deletedAt: null,
    tasks: [],
    ...partial,
  };
}

describe("projectLiveDownloads", () => {
  it("projects ingesting as waiting, running, retrying, or blocked", () => {
    const rows = projectLiveDownloads([
      save({
        id: "run",
        status: "ingesting",
        title: "Running",
        tasks: [
          {
            op: "harvest_metadata",
            status: "done",
            attempts: 1,
            maxAttempts: 5,
            lastError: null,
            nextRunAt: 0,
            updatedAt: 0,
          },
          {
            op: "fetch_video_ytdlp",
            status: "running",
            attempts: 1,
            maxAttempts: 5,
            lastError: null,
            nextRunAt: 0,
            updatedAt: 0,
          },
        ],
      }),
      save({
        id: "retry",
        status: "ingesting",
        title: "Retrying",
        tasks: [
          {
            op: "fetch_blobs",
            status: "deferred",
            deferredReason: "retry_backoff",
            attempts: 3,
            maxAttempts: 5,
            lastError: "TransientError: fetch_blobs: connection reset",
            nextRunAt: 0,
            updatedAt: 0,
          },
        ],
      }),
      save({
        id: "block",
        status: "ingesting",
        title: "Blocked",
        tasks: [
          {
            op: "fetch_blobs",
            status: "blocked",
            attempts: 2,
            maxAttempts: 5,
            lastError: "blocked by rate limit",
            nextRunAt: 0,
            updatedAt: 0,
          },
        ],
      }),
      save({ id: "wait", status: "ingesting", title: "Waiting" }),
      save({ id: "fail", status: "failed", title: "Failed" }),
      save({ id: "done", status: "complete", title: "Done" }),
    ]);
    expect(rows.map((r) => [r.saveId, r.status])).toEqual([
      ["run", "running"],
      ["retry", "retrying"],
      ["wait", "waiting"],
      ["block", "blocked"],
      ["fail", "failed"],
    ]);
    expect(rows.find((r) => r.saveId === "run")?.stage).toBe(
      "Downloading video",
    );
    expect(rows.find((r) => r.saveId === "run")?.progress).toBe(0.5);
    expect(rows.find((r) => r.saveId === "retry")?.error).toBe(
      "Connection reset",
    );
  });

  it("marks pasted ingest so Pause Queue does not relabel it", () => {
    const rows = projectLiveDownloads([
      save({
        id: "paste",
        status: "ingesting",
        tasks: [
          {
            op: "harvest_metadata",
            status: "pending",
            attempts: 0,
            maxAttempts: 5,
            lastError: null,
            nextRunAt: 0,
            updatedAt: 0,
            interactive: true,
          },
        ],
      }),
    ]);
    expect(rows[0]?.interactive).toBe(true);
  });

  it("puts work in flight above the queue no matter how old it is", () => {
    const rows = projectLiveDownloads([
      save({ id: "fresh", status: "ingesting", savedAt: 5000 }),
      save({
        id: "old-runner",
        status: "ingesting",
        savedAt: 1000,
        tasks: [
          {
            op: "fetch_blobs",
            status: "running",
            attempts: 1,
            maxAttempts: 5,
            lastError: null,
            nextRunAt: 0,
            updatedAt: 0,
          },
        ],
      }),
    ]);
    expect(rows.map((r) => r.saveId)).toEqual(["old-runner", "fresh"]);
  });

  it("skips deleted saves", () => {
    const rows = projectLiveDownloads([
      save({ id: "gone", status: "failed", deletedAt: 1 }),
    ]);
    expect(rows).toEqual([]);
  });

  it("skips local imports", () => {
    const rows = projectLiveDownloads([
      save({ id: "local", source: "local", status: "failed" }),
    ]);
    expect(rows).toEqual([]);
  });

  it("projects skipped saves so harvest can leave them alone", () => {
    const rows = projectLiveDownloads([
      save({ id: "skip", status: "skipped", title: "Ignored clip" }),
    ]);
    expect(rows[0]?.status).toBe("skipped");
    expect(statusBucket("skipped")).toBe("skipped");
  });
});

describe("matchesDownloadFilters", () => {
  const rows = projectLiveDownloads([
    save({ id: "a", status: "failed", title: "Clip" }),
  ]);
  const row = rows[0];
  if (!row) throw new Error("expected a row");

  it("hides only completed downloads by default", () => {
    const filters = defaultDownloadFilters();
    expect(matchesDownloadFilters(row, filters)).toBe(true);
    expect(
      matchesDownloadFilters({ ...row, status: "complete" }, filters),
    ).toBe(false);
    expect(showsCompletedDownloads(filters)).toBe(false);
    expect(downloadFiltersActive({ ...filters, q: "clip" })).toBe(false);
  });

  it("shows every status when the status filter is cleared", () => {
    const filters = {
      ...defaultDownloadFilters(),
      statuses: new Set<StatusFilter>(),
    };
    expect(
      matchesDownloadFilters({ ...row, status: "complete" }, filters),
    ).toBe(true);
    expect(showsCompletedDownloads(filters)).toBe(true);
    expect(downloadFiltersActive(filters)).toBe(true);
  });

  it("hides failed when that status is off", () => {
    const filters = {
      ...defaultDownloadFilters(),
      statuses: new Set<StatusFilter>(["active"]),
    };
    expect(matchesDownloadFilters(row, filters)).toBe(false);
  });

  it("matches search against the title", () => {
    const filters = defaultDownloadFilters();
    filters.q = "clip";
    expect(matchesDownloadFilters(row, filters)).toBe(true);
    filters.q = "missing";
    expect(matchesDownloadFilters(row, filters)).toBe(false);
  });

  it("matches a YouTube URL stored as web", () => {
    const [webRow] = projectLiveDownloads([
      save({
        id: "yt",
        status: "failed",
        title: "Reel",
        source: "web",
        url: "https://www.youtube.com/watch?v=abc",
      }),
    ]);
    if (!webRow) throw new Error("expected a row");
    expect(
      matchesDownloadFilters(webRow, {
        ...defaultDownloadFilters(),
        sources: new Set(["youtube"]),
      }),
    ).toBe(true);
    expect(
      matchesDownloadFilters(webRow, {
        ...defaultDownloadFilters(),
        sources: new Set(["twitter"]),
      }),
    ).toBe(false);
  });
});

describe("mergeDownloadRows", () => {
  it("drops history rows that are still live", () => {
    const live = projectLiveDownloads([
      save({ id: "a", status: "failed", title: "Live" }),
    ]);
    const history = [
      historyToDownloadRow({
        id: 1,
        saveId: "a",
        title: "Old",
        url: "https://x.com/i/web/status/a",
        source: "twitter",
        outcome: "complete",
        durationMs: 1000,
        attempts: 1,
        failedOp: null,
        error: null,
        ts: 1,
      }),
      historyToDownloadRow({
        id: 2,
        saveId: "b",
        title: "Saved",
        url: "https://x.com/i/web/status/b",
        source: "twitter",
        outcome: "complete",
        durationMs: 800,
        attempts: 1,
        failedOp: null,
        error: null,
        ts: 2,
      }),
    ];
    expect(mergeDownloadRows(live, history).map((r) => r.saveId)).toEqual([
      "a",
      "b",
    ]);
  });
});

/** A page of rows numbered from newest to oldest. */
function historyPage(
  from: number,
  to: number,
  total: number | null,
): HistoryPage {
  return {
    rows: Array.from({ length: from - to + 1 }, (_, index) => ({
      id: from - index,
      saveId: `save-${from - index}`,
      title: null,
      url: "https://example.com",
      source: "youtube",
      outcome: "complete",
      durationMs: 0,
      attempts: 1,
      failedOp: null,
      error: null,
      ts: from - index,
    })),
    nextCursor: to > 1 ? { ts: to, id: to } : null,
    total,
  };
}
const rowIds = (pages: ReadonlyArray<HistoryPage> | null) =>
  pages?.flatMap((item) => item.rows.map((row) => row.id));

describe("mergeNewestHistory", () => {
  it("adds new rows above the loaded ones and keeps the rest", () => {
    const loaded = [historyPage(20, 16, 20), historyPage(15, 6, null)];
    const merged = mergeNewestHistory(loaded, historyPage(22, 18, 22));
    expect(rowIds(merged)).toEqual(
      Array.from({ length: 17 }, (_, index) => 22 - index),
    );
    expect(merged?.[0]?.total).toBe(22);
    expect(merged?.[0]?.nextCursor).toEqual({ ts: 16, id: 16 });
    expect(merged?.[1]).toBe(loaded[1]);
  });

  it("asks for a full reload when more finished than one page holds", () => {
    expect(
      mergeNewestHistory([historyPage(20, 16, 20)], historyPage(30, 26, 30)),
    ).toBeNull();
  });

  it("uses the newest page alone when it holds the whole history", () => {
    const newest = historyPage(3, 1, 3);
    expect(mergeNewestHistory([historyPage(20, 16, 20)], newest)).toEqual([
      newest,
    ]);
  });
});
