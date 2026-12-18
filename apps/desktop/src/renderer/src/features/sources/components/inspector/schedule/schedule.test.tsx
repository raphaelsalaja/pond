/** Verifies that SourceSchedule shows how Fetch Interval relates to the global schedule. */
import { PrefsSchema } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { loadPrefs, patchPrefsSection } from "@/shared/state/prefs";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { bridge } from "@/shared/test/pond-bridge";
import { SourceSchedule } from ".";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  settingsDialog.close();
});

it("says a custom interval overrides the global schedule and links to Settings > Schedule", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
    },
  });
  await act(async () => {
    await loadPrefs();
  });

  await act(async () =>
    root.render(
      <SourceSchedule
        target={{ kind: "account", id: "x-1" }}
        sync={{ paused: false, intervalHours: 3 }}
        onChanged={() => {}}
        actions={null}
      />,
    ),
  );

  expect(host.textContent).not.toContain("Schedule in Settings");
  expect(host.textContent).toContain("Overrides the global schedule");
  const open = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "global schedule",
  );
  expect(open).toBeDefined();
  await act(async () => open?.click());
  expect(settingsDialog.get()).toMatchObject({
    open: true,
    section: "schedule",
    hash: null,
  });
});

it("says the Default interval follows the global schedule", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
    },
  });
  await act(async () => {
    await loadPrefs();
  });

  await act(async () =>
    root.render(
      <SourceSchedule
        target={{ kind: "account", id: "x-1" }}
        sync={{ paused: false }}
        onChanged={() => {}}
        actions={null}
      />,
    ),
  );

  expect(host.textContent).toContain("Follows the global schedule (");
  expect(host.textContent).not.toContain("Overrides the global schedule");
});

it("links to Global Schedule from Automatic Fetching when global fetching is off", async () => {
  const prefs = PrefsSchema.parse({});
  prefs.sync.cron.enabled = false;
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "settings.setPrefs": () => ({ ok: true, prefs }),
    },
  });
  await act(async () => {
    await patchPrefsSection("sync", { cron: prefs.sync.cron });
  });

  await act(async () =>
    root.render(
      <SourceSchedule
        target={{ kind: "account", id: "x-1" }}
        sync={{ paused: false, intervalHours: 3 }}
        onChanged={() => {}}
        actions={null}
      />,
    ),
  );

  expect(host.textContent).toContain(
    "Automatic fetching is off in the global schedule.",
  );
  expect(host.textContent).toContain(
    "Inactive while the global schedule is off.",
  );
  expect(host.textContent).not.toContain("Overrides the global schedule");
  const open = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "global schedule",
  );
  expect(open).toBeDefined();
  await act(async () => open?.click());
  expect(settingsDialog.get()).toMatchObject({
    open: true,
    section: "schedule",
    hash: null,
  });
});
