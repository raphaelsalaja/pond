import { describe, expect, it } from "vitest";
import { activityDetail, trayPanelStatusLabel } from "./model";

describe("trayPanelStatusLabel", () => {
  it("is quiet when the library is up to date", () => {
    expect(
      trayPanelStatusLabel({ paused: false, ingesting: 0, inflight: 0 }),
    ).toBe("Up to date");
  });

  it("separates running and waiting work", () => {
    expect(
      trayPanelStatusLabel({ paused: false, ingesting: 8, inflight: 3 }),
    ).toBe("Saving 3 of 8");
    expect(
      trayPanelStatusLabel({ paused: false, ingesting: 8, inflight: 0 }),
    ).toBe("8 waiting");
  });

  it("lets paused work say so", () => {
    expect(
      trayPanelStatusLabel({ paused: true, ingesting: 8, inflight: 0 }),
    ).toBe("Paused");
    expect(
      trayPanelStatusLabel({ paused: true, ingesting: 0, inflight: 0 }),
    ).toBe("Paused");
  });
});

describe("activityDetail", () => {
  const row = {
    id: "save",
    title: "Save",
    url: "https://example.com",
    source: "web" as const,
    stage: "Downloading media",
    progress: 0.4,
    error: null,
  };

  it("combines stage with queue state", () => {
    expect(activityDetail({ ...row, state: "running" })).toBe(
      "Downloading media",
    );
    expect(activityDetail({ ...row, state: "retrying" })).toBe(
      "Downloading media · retrying",
    );
    expect(activityDetail({ ...row, state: "waiting" })).toBe(
      "Waiting in queue",
    );
  });

  it("uses the failure reason", () => {
    expect(
      activityDetail({ ...row, state: "failed", error: "Auth expired" }),
    ).toBe("Auth expired");
  });
});
