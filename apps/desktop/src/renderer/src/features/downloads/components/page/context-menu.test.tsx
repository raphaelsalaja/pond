import type { Source } from "@pond/schema/db";
import { expect, it } from "vitest";
import type { SourcePause } from "@/features/downloads/hooks/use-source-gates";
import type { DownloadRow } from "@/features/downloads/lib/status-feed";
import { bridge } from "@/shared/test/pond-bridge";
import { buildDownloadMenuItems } from "./context-menu";

function row(
  status: DownloadRow["status"],
  error: string | null = null,
): DownloadRow {
  return {
    id: status,
    saveId: status,
    name: status,
    url: `https://example.com/${status}`,
    source: "web",
    status,
    stage: null,
    op: null,
    progress: null,
    attempts: 0,
    error,
    ts: 1,
    durationMs: null,
    live: true,
  };
}

function pauseOf(...sources: Array<Source>) {
  const changes: Array<[Source, boolean]> = [];
  const pause: SourcePause = {
    paused: () => sources,
    set: async (source, paused) => {
      changes.push([source, paused]);
    },
  };
  return { ...pause, changes };
}

function visible(rows: Array<DownloadRow>, pause = pauseOf()) {
  return buildDownloadMenuItems(rows, pause).flatMap((item) =>
    "label" in item && !item.hidden ? [item] : [],
  );
}

function disabled(items: ReturnType<typeof visible>) {
  return items.map((item) =>
    "disabled" in item ? (item.disabled ?? false) : false,
  );
}

it("keeps download actions in the row context menu", () => {
  const failed = visible([row("failed", "Network error")]);
  expect(failed.map((item) => item.label)).toEqual([
    "Retry Download",
    "Refresh from Source",
    "Resume Download",
    "Cancel Download",
    "Skip Download",
    "Open Link",
    "Copy Link",
    "Copy Error",
    "Move to Trash",
    "Clear Selection",
  ]);
  expect(disabled(failed)).toEqual([
    false,
    false,
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);

  const running = visible([row("running")]);
  expect(running.map((item) => item.label)).toEqual([
    "Retry Download",
    "Resume Download",
    "Cancel Download",
    "Skip Download",
    "Pause Web",
    "Open Link",
    "Copy Link",
    "Move to Trash",
    "Clear Selection",
  ]);
  expect(disabled(running)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
});

function click(rows: Array<DownloadRow>, label: string, pause = pauseOf()) {
  const item = visible(rows, pause).find((entry) => entry.label === label);
  if (item && "onClick" in item) item.onClick?.();
}

it("offers Copy Error whenever the download recorded an error", () => {
  bridge.use({ query: { "clipboard.writeText": () => ({ ok: true }) } });
  click(
    [{ ...row("retrying"), lastError: "TransientError: scrape timeout" }],
    "Copy Error",
  );
  expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
    text: "Scrape timeout",
  });
});

it("opens the source link in the browser", () => {
  bridge.use({ openExternal: async () => ({ ok: true }) });
  click([row("dead")], "Open Link");
  expect(window.pond.openExternal).toHaveBeenCalledWith(
    "https://example.com/dead",
  );
  const local = { ...row("failed"), url: "pond:local/file" };
  expect(visible([local]).map((item) => item.label)).not.toContain("Open Link");
});

function actionStates(status: DownloadRow["status"]) {
  return Object.fromEntries(
    visible([row(status)]).map((item): [string, boolean] => [
      String(item.label),
      "disabled" in item ? (item.disabled ?? false) : false,
    ]),
  );
}

it("retries downloads that ran out of attempts but not canceled ones", () => {
  expect(actionStates("dead")).toMatchObject({
    "Retry Download": false,
    "Cancel Download": true,
  });
  expect(actionStates("cancelled")).toMatchObject({
    "Retry Download": true,
    "Cancel Download": true,
  });
  expect(actionStates("waiting")).toMatchObject({
    "Retry Download": true,
    "Cancel Download": false,
  });
});

it("resumes canceled and skipped downloads but not failed or waiting ones", () => {
  for (const status of ["cancelled", "skipped"] as const) {
    expect(actionStates(status)).toMatchObject({ "Resume Download": false });
  }
  for (const status of ["dead", "waiting", "running", "complete"] as const) {
    expect(actionStates(status)).toMatchObject({ "Resume Download": true });
  }
});

it("resumes only the stopped downloads in a selection", async () => {
  const sent = Promise.withResolvers<Array<string>>();
  bridge.use({
    query: {
      "saves.resumeIngest": ({ ids }) => {
        sent.resolve(ids);
        return { ok: true, resumed: ids.length };
      },
    },
  });
  click(
    [row("cancelled"), row("failed"), row("skipped"), row("running")],
    "Resume Selected",
  );
  expect(await sent.promise).toEqual(["cancelled", "skipped"]);
});

function labels(rows: Array<DownloadRow>) {
  return visible(rows).map((item) => item.label);
}

it("offers Refresh from Source only when a failed download has a link", () => {
  expect(labels([row("dead")])).toContain("Refresh from Source");
  expect(labels([row("complete"), row("failed")])).toContain(
    "Refresh from Source",
  );
  for (const status of ["complete", "running", "cancelled"] as const) {
    expect(labels([row(status)])).not.toContain("Refresh from Source");
  }
  expect(labels([{ ...row("failed"), url: "" }])).not.toContain(
    "Refresh from Source",
  );
});

it("refreshes only the failed downloads in a selection", async () => {
  const sent: Array<string> = [];
  const finished = Promise.withResolvers<void>();
  bridge.use({
    refreshSave: async (id) => {
      sent.push(id);
      if (id === "dead") finished.resolve();
      return { ok: true, method: "og", created: false };
    },
  });
  click(
    [row("complete"), row("failed"), row("running"), row("dead")],
    "Refresh from Source",
  );
  await finished.promise;
  expect(sent).toEqual(["failed", "dead"]);
});

it("offers Open Save only for a finished download", () => {
  expect(visible([row("complete")])[0]?.label).toBe("Open Save");
  expect(
    visible([row("complete"), row("failed")]).map((item) => item.label),
  ).not.toContain("Open Save");
});

it("copies every selected link and Pond links for finished downloads", () => {
  bridge.use({
    query: {
      "clipboard.writeText": () => ({ ok: true }),
      "saves.copyInternalLinks": () => ({ ok: true }),
    },
  });
  const rows = [row("complete"), row("failed")];
  const labels = visible(rows).map((item) => item.label);
  expect(labels).toContain("Copy Links");
  expect(labels).toContain("Copy Pond Link");

  click(rows, "Copy Links");
  expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
    text: "https://example.com/complete\nhttps://example.com/failed",
  });
  click(rows, "Copy Pond Link");
  expect(window.pond.query).toHaveBeenCalledWith("saves.copyInternalLinks", {
    ids: ["complete"],
  });
  expect(visible([row("failed")]).map((item) => item.label)).not.toContain(
    "Copy Pond Link",
  );
});

it("pauses and resumes the source every selected download came from", () => {
  const rows: Array<DownloadRow> = [
    { ...row("waiting"), source: "instagram" },
    { ...row("running"), source: "instagram" },
  ];
  const open = pauseOf("tiktok");
  click(rows, "Pause Instagram", open);
  expect(open.changes).toEqual([["instagram", true]]);

  const paused = pauseOf("instagram");
  click(rows, "Resume Instagram", paused);
  expect(paused.changes).toEqual([["instagram", false]]);
});

it("leaves the source alone when it has nothing to pause or isn't the only one", () => {
  for (const rows of [
    [row("complete")],
    [row("waiting"), { ...row("running"), source: "instagram" as const }],
  ]) {
    expect(
      visible(rows).filter((item) =>
        /^(Pause|Resume) (Web|Instagram)$/.test(`${item.label}`),
      ),
    ).toEqual([]);
  }
});

it("resumes a canceled download and its paused source separately", () => {
  const canceled: DownloadRow = { ...row("cancelled"), source: "youtube" };
  const paused = visible([canceled], pauseOf("youtube"));
  expect(
    paused.flatMap((item) =>
      `${item.label}`.startsWith("Resume ") &&
      !("disabled" in item && item.disabled)
        ? [item.label]
        : [],
    ),
  ).toEqual(["Resume Download", "Resume YouTube"]);
  expect(visible([canceled]).map((item) => item.label)).not.toContain(
    "Pause YouTube",
  );
});
