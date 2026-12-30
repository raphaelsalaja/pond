import { afterEach, expect, it, vi } from "vitest";
import { statusFeed } from "@/features/downloads/lib/status-feed";
import type { DownloadRow } from "@/features/downloads/lib/status-feed";
import { downloadsSelection } from "@/features/downloads/state/downloads-selection";
import type { NotifyOptions } from "@/shared/lib/toast";
import {
  canRefreshDownload,
  clearUnfinishedDownloads,
  refreshDownloadRows,
  trashDownloadRows,
} from "./actions";

const row: DownloadRow = {
  id: "save-1",
  saveId: "save-1",
  name: "Download",
  url: "https://example.com",
  source: "web",
  status: "failed",
  stage: null,
  op: null,
  progress: null,
  attempts: 1,
  error: null,
  ts: 0,
  durationMs: null,
  live: true,
};

function createTrashFake(outcome: "trashed" | "rejected") {
  const trashed: Array<ReadonlyArray<string>> = [];
  const notices: Array<NotifyOptions> = [];
  let undone = 0;
  return {
    trashed,
    notices,
    undone: () => undone,
    dependencies: {
      trash: async (ids: ReadonlyArray<string>) => {
        trashed.push(ids);
        if (outcome === "rejected") throw new Error("Disk unavailable");
        return { changed: ids.length, undoId: null };
      },
      notify: (options: NotifyOptions) => {
        notices.push(options);
        return options.id;
      },
      undo: async () => {
        undone += 1;
        return { ok: true };
      },
    },
  };
}

afterEach(() => {
  downloadsSelection.clear();
  vi.restoreAllMocks();
});

it("moves downloads to Trash immediately and offers Undo", async () => {
  const fake = createTrashFake("trashed");
  downloadsSelection.set([row]);

  await trashDownloadRows([row], fake.dependencies);

  expect(fake.trashed).toEqual([["save-1"]]);
  await vi.waitFor(() => expect(downloadsSelection.size()).toBe(0));
  expect(fake.notices).toEqual([
    expect.objectContaining({
      title: "Moved download to Trash",
      action: expect.objectContaining({ label: "Undo" }),
    }),
  ]);

  fake.notices[0]?.action?.onClick();
  expect(fake.undone()).toBe(1);
});

it("does not offer Undo when no downloads changed", async () => {
  const fake = createTrashFake("trashed");
  fake.dependencies.trash = async (ids: ReadonlyArray<string>) => {
    fake.trashed.push(ids);
    return { changed: 0, undoId: null };
  };
  downloadsSelection.set([row]);

  await expect(trashDownloadRows([row], fake.dependencies)).resolves.toBe(
    false,
  );

  expect(downloadsSelection.size()).toBe(1);
  expect(fake.notices).toEqual([]);
});

it("handles a rejected Undo request", async () => {
  const fake = createTrashFake("trashed");
  const reported = Promise.withResolvers<void>();
  fake.dependencies.undo = async () => {
    throw new Error("Undo unavailable");
  };

  await trashDownloadRows([row], {
    ...fake.dependencies,
    undoFailed: () => reported.resolve(),
  });
  expect(fake.notices).toHaveLength(1);
  fake.notices[0]?.action?.onClick();

  await reported.promise;
});

it("reloads hidden downloads after Undo restores them", async () => {
  const notices: Array<NotifyOptions> = [];
  const events: Array<string> = [];

  await expect(
    clearUnfinishedDownloads({
      clear: async () => ({ changed: 2, ids: ["loaded", "hidden"] }),
      invalidate: () => events.push("invalidate"),
      reconcile: () => events.push("reconcile"),
      reload: async () => {
        events.push("reload");
      },
      notify: (options) => {
        notices.push(options);
        return options.id;
      },
      undo: async () => ({ ok: true }),
    }),
  ).resolves.toBe(true);
  notices[0]?.action?.onClick();

  await vi.waitFor(() =>
    expect(events).toEqual(["invalidate", "reconcile", "invalidate", "reload"]),
  );
});

it("keeps the selection and skips the Undo notice when Trash fails", async () => {
  const fake = createTrashFake("rejected");
  downloadsSelection.set([row]);

  await expect(trashDownloadRows([row], fake.dependencies)).resolves.toBe(
    false,
  );

  expect(fake.trashed).toEqual([["save-1"]]);
  expect(downloadsSelection.size()).toBe(1);
  expect(fake.notices).toEqual([]);
});

function download(
  saveId: string,
  status: DownloadRow["status"],
  url = `https://example.com/${saveId}`,
): DownloadRow {
  return { ...row, id: saveId, saveId, status, url };
}

/** Records each Save sent to Refresh from Source and fails the ones named. */
function refreshFake(...failing: Array<string>) {
  const refreshed: Array<string> = [];
  return {
    refreshed,
    refresh: async (id: string) => {
      refreshed.push(id);
      if (id === "throws") throw new Error("Library closed");
      return { ok: !failing.includes(id) };
    },
  };
}

it("offers Refresh from Source only for failed downloads that have a link", () => {
  expect(canRefreshDownload(download("a", "failed"))).toBe(true);
  expect(canRefreshDownload(download("a", "dead"))).toBe(true);
  expect(canRefreshDownload(download("a", "failed", ""))).toBe(false);
  expect(canRefreshDownload(download("a", "failed", "pond:local/file"))).toBe(
    false,
  );
  for (const status of [
    "complete",
    "running",
    "waiting",
    "cancelled",
  ] as const) {
    expect(canRefreshDownload(download("a", status))).toBe(false);
  }
});

it("refreshes each failed Save in a mixed selection once", async () => {
  const fake = refreshFake();
  const failures = vi.spyOn(statusFeed, "error");
  const rows = [
    download("failed", "failed"),
    { ...download("failed", "failed"), id: "failed-again" },
    download("done", "complete"),
    download("active", "running"),
    download("dead", "dead"),
    download("no-link", "failed", ""),
  ];
  downloadsSelection.set(rows);

  await expect(refreshDownloadRows(rows, fake.refresh)).resolves.toBe(true);

  expect(fake.refreshed).toEqual(["failed", "dead"]);
  expect(downloadsSelection.size()).toBe(0);
  expect(failures).not.toHaveBeenCalled();
});

it("says how many downloads could not be refreshed", async () => {
  const fake = refreshFake("b");
  const failures = vi.spyOn(statusFeed, "error");
  const rows = [
    download("a", "failed"),
    download("b", "failed"),
    download("throws", "dead"),
    download("c", "dead"),
  ];

  await expect(refreshDownloadRows(rows, fake.refresh)).resolves.toBe(true);

  expect(fake.refreshed).toEqual(["a", "b", "throws", "c"]);
  expect(failures).toHaveBeenCalledWith(
    "Refresh from source",
    "Couldn't refresh 2 of 4 downloads from source. Try again.",
  );
});

it("keeps the selection when no download could be refreshed", async () => {
  const fake = refreshFake("a");
  const failures = vi.spyOn(statusFeed, "error");
  const rows = [download("a", "failed")];
  downloadsSelection.set(rows);

  await expect(refreshDownloadRows(rows, fake.refresh)).resolves.toBe(false);

  expect(downloadsSelection.size()).toBe(1);
  expect(failures).toHaveBeenCalledWith(
    "Refresh from source",
    "Couldn't refresh from source. Try again.",
  );
});
