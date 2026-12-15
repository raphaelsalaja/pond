import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { setAppRouter } from "./app-router";
import {
  DEFAULT_SETTINGS_SECTION,
  openSettings,
  openSettingsPath,
  pageBehindSettings,
  rememberSettingsSection,
  resolveSettingsLocation,
  resolveSettingsSection,
} from "./open-settings";

function opened(section?: string, hash?: string) {
  openSettings(section, hash);
  const { open, section: page, hash: row } = settingsDialog.get();
  return { open, section: page, hash: row };
}

describe("opening Settings", () => {
  afterEach(() => {
    rememberSettingsSection(DEFAULT_SETTINGS_SECTION);
    settingsDialog.close();
  });

  it("opens the dialog on the page asked for", () => {
    expect(resolveSettingsSection("models")).toBe("models");
    expect(opened("personalization")).toEqual({
      open: true,
      section: "personalization",
      hash: null,
    });
    expect(opened("sources-youtube").section).toBe("sources-youtube");
  });

  it("opens a page that moved at its new home", () => {
    expect(opened("images")).toMatchObject({
      section: "downloads",
      hash: "images",
    });
    expect(opened("videos")).toMatchObject({
      section: "downloads",
      hash: "videos",
    });
    expect(opened("agent-models")).toMatchObject({
      section: "models",
      hash: null,
    });
    expect(opened("backups")).toMatchObject({
      section: "storage",
      hash: "storage-backups",
    });
    expect(opened("sources")).toMatchObject({
      section: "downloads",
      hash: "site-overrides",
    });
    expect(resolveSettingsSection("backups")).toBe("storage");
  });

  it("keeps a moved row's anchor on its new page", () => {
    expect(opened("images", "setting-images-splitPosts")).toMatchObject({
      section: "downloads",
      hash: "setting-downloads-splitPosts",
    });
    expect(opened("backups", "#setting-backups-restore")).toMatchObject({
      section: "storage",
      hash: "setting-storage-restore",
    });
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

  it("sends unknown pages to the default page", () => {
    expect(resolveSettingsSection("nope")).toBe(DEFAULT_SETTINGS_SECTION);
    expect(opened("nope", "setting-processing-enableClip")).toMatchObject({
      section: DEFAULT_SETTINGS_SECTION,
      hash: "setting-processing-enableClip",
    });
  });

  it("reopens the last page when none is asked for", () => {
    openSettings("processing");
    expect(opened().section).toBe("processing");
    expect(opened(undefined, "setting-processing-semanticSearch")).toEqual({
      open: true,
      section: "processing",
      hash: "setting-processing-semanticSearch",
    });
  });

  it("opens Settings links from the main process", () => {
    expect(openSettingsPath("/settings/images#setting-images-format")).toBe(
      true,
    );
    expect(settingsDialog.get()).toMatchObject({
      section: "downloads",
      hash: "setting-downloads-format",
    });
    expect(openSettingsPath("/settings")).toBe(true);
    expect(openSettingsPath("/sources")).toBe(false);
  });
});

it("keeps the page the user was on behind Settings", async () => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/sources"] }),
  });
  setAppRouter(router);
  expect(pageBehindSettings()).toBe("/");
  await router.load();
  expect(pageBehindSettings()).toBe("/sources");
});
