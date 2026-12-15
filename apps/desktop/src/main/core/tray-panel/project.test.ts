import { describe, expect, it } from "vitest";
import {
  displaySaveTitle,
  humanizeIngestError,
  projectTrayPanelActivity,
  projectTrayPanelAttention,
} from "./project";
import type { TrayPanelSaveInput, TrayPanelTaskInput } from "./project";

function task(patch: Partial<TrayPanelTaskInput>): TrayPanelTaskInput {
  return {
    op: "harvest_metadata",
    status: "pending",
    deferredReason: null,
    lastError: null,
    updatedAt: 0,
    ...patch,
  };
}

function save(patch: Partial<TrayPanelSaveInput>): TrayPanelSaveInput {
  return {
    id: "save",
    title: null,
    url: "https://example.com/post",
    source: "web",
    status: "ingesting",
    savedAt: 1000,
    tasks: [],
    ...patch,
  };
}

describe("tray panel activity projection", () => {
  it("marks running saves with their stage and progress", () => {
    const rows = projectTrayPanelActivity([
      save({
        id: "running",
        title: "A video",
        tasks: [
          task({ op: "harvest_metadata", status: "done" }),
          task({ op: "fetch_video_ytdlp", status: "running" }),
        ],
      }),
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        id: "running",
        state: "running",
        stage: "Downloading video",
        progress: 0.5,
      }),
    ]);
  });

  it("separates retrying, waiting, and failed work", () => {
    const rows = projectTrayPanelActivity([
      save({
        id: "retry",
        tasks: [task({ status: "deferred", deferredReason: "retry_backoff" })],
      }),
      save({ id: "waiting", tasks: [task({ status: "pending" })] }),
      save({
        id: "failed",
        status: "failed",
        tasks: [
          task({
            status: "dead",
            lastError: "Error: network offline",
            updatedAt: 20,
          }),
        ],
      }),
    ]);
    expect(rows.map((row) => [row.id, row.state])).toEqual([
      ["retry", "retrying"],
      ["waiting", "waiting"],
      ["failed", "failed"],
    ]);
    expect(rows.at(-1)?.error).toBe("Network offline");
  });

  it("sorts running work before queued work and caps the list", () => {
    const rows = projectTrayPanelActivity(
      [
        save({ id: "waiting", tasks: [task({ status: "pending" })] }),
        save({ id: "running", tasks: [task({ status: "running" })] }),
        save({ id: "second", tasks: [task({ status: "running" })] }),
        save({ id: "third", tasks: [task({ status: "pending" })] }),
      ],
      3,
    );
    expect(rows.map((row) => row.id)).toEqual(["running", "second", "waiting"]);
  });
});

describe("tray panel attention projection", () => {
  it("surfaces failed saves before source gates", () => {
    const rows = projectTrayPanelAttention(
      [
        save({
          id: "broken",
          title: "Broken post",
          status: "failed",
          tasks: [task({ status: "dead", lastError: "Error: no auth" })],
        }),
      ],
      [
        {
          source: "youtube",
          state: "open",
          reason: "auth_required",
          retryAt: null,
        },
      ],
    );
    expect(rows.map((row) => row.title)).toEqual([
      "Broken post",
      "YouTube sign-in required",
    ]);
    expect(rows.map((row) => row.target)).toEqual(["downloads", "sources"]);
  });

  it("leaves global pause to the header status", () => {
    expect(
      projectTrayPanelAttention(
        [],
        [
          {
            source: "youtube",
            state: "paused",
            reason: "global_pause",
            retryAt: null,
          },
        ],
      ),
    ).toEqual([]);
  });

  it("describes paused and cooling-down sources", () => {
    const rows = projectTrayPanelAttention(
      [],
      [
        {
          source: "instagram",
          state: "paused",
          reason: "manual",
          retryAt: null,
        },
        {
          source: "youtube",
          state: "open",
          reason: "rate_limit",
          retryAt: 10_000 + 5 * 60_000,
        },
      ],
      10_000,
    );
    expect(rows[0]).toEqual(
      expect.objectContaining({
        title: "Instagram is paused",
        detail: "Resume it from Sources",
      }),
    );
    expect(rows[1]).toEqual(
      expect.objectContaining({
        title: "YouTube is cooling down",
        detail: "Trying again in 5m",
      }),
    );
  });
});

describe("small tray panel copy helpers", () => {
  it("uses a host for untitled web saves", () => {
    expect(displaySaveTitle(null, "https://example.com/a")).toBe("example.com");
    expect(displaySaveTitle("  ", "not a url")).toBe("not a url");
  });

  it("humanizes empty and prefixed ingest errors", () => {
    expect(humanizeIngestError(null)).toBe("Couldn't finish this save");
    expect(humanizeIngestError("Error: auth expired")).toBe("Auth expired");
  });
});
