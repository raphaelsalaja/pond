import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { setAppRouter } from "./app-router";
import {
  DEFAULT_SETTINGS_SECTION,
  openSettings,
  rememberSettingsSection,
  resolveSettingsLocation,
  resolveSettingsSection,
  settingsHref,
} from "./open-settings";

describe("settings hrefs", () => {
  afterEach(() => {
    rememberSettingsSection(DEFAULT_SETTINGS_SECTION);
  });

  it("keeps canonical section paths", () => {
    expect(resolveSettingsSection("models")).toBe("models");
    expect(settingsHref("personalization")).toBe("/settings/personalization");
    expect(settingsHref("mcp")).toBe("/settings/mcp");
    expect(settingsHref("downloads")).toBe("/settings/downloads");
    expect(settingsHref("sources-youtube")).toBe("/settings/sources-youtube");
    expect(settingsHref("shortcuts")).toBe("/settings/shortcuts");
  });

  it("opens a page that moved at its new home", () => {
    expect(settingsHref("images")).toBe("/settings/downloads#images");
    expect(settingsHref("videos")).toBe("/settings/downloads#videos");
    expect(settingsHref("agent-models")).toBe("/settings/models#models");
    expect(settingsHref("backups")).toBe("/settings/storage#storage-backups");
    expect(settingsHref("schedule")).toBe("/settings/sources#schedule");
    expect(resolveSettingsSection("backups")).toBe("storage");
  });

  it("keeps a moved row's anchor on its new page", () => {
    expect(settingsHref("images", "setting-images-splitPosts")).toBe(
      "/settings/downloads#setting-downloads-splitPosts",
    );
    expect(settingsHref("backups", "#setting-backups-restore")).toBe(
      "/settings/storage#setting-storage-restore",
    );
  });

  it("keeps the requested field anchor", () => {
    expect(
      resolveSettingsLocation(
        "processing",
        "#setting-processing-semanticSearch",
      ),
    ).toEqual({
      section: "processing",
      hash: "setting-processing-semanticSearch",
    });
  });

  it("sends unknown paths to the default section", () => {
    expect(resolveSettingsSection("nope")).toBe(DEFAULT_SETTINGS_SECTION);
  });

  it("reopens the last section when none is asked for", () => {
    settingsHref("processing");
    expect(settingsHref()).toBe("/settings/processing");
    expect(settingsHref(undefined, "setting-processing-semanticSearch")).toBe(
      "/settings/processing#setting-processing-semanticSearch",
    );
  });
});

it("opens Settings inside the Library window at the canonical location", () => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  });
  setAppRouter(router);
  openSettings("nope", "setting-processing-enableClip");
  expect(router.history.location.href).toBe(
    `/settings/${DEFAULT_SETTINGS_SECTION}#setting-processing-enableClip`,
  );
});
