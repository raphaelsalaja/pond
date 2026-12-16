import { DOWNLOAD_SOURCE_IDS } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import type { QueryResult } from "@shared/query-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SettingsSectionView } from "@/features/settings/components/engine";
import { sourceDownloadsSection } from "@/features/settings/lib/config-source-downloads";
import {
  DEFAULT_IMAGE_DOWNLOAD,
  DEFAULT_VIDEO_DOWNLOAD,
} from "@/features/settings/lib/section-types";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { bridge } from "@/shared/test/pond-bridge";
import { DownloadSources, MissingVideos } from ".";

let host: HTMLDivElement;
let root: Root;

function stubPond(
  overrides: {
    videoDownloadSources?: QueryResult<"settings.get">["videoDownloadSources"];
    missing?: number;
  } = {},
) {
  bridge.use({
    query: {
      "saves.missingVideoCount": () => ({ count: overrides.missing ?? 0 }),
      "saves.downloadMissingVideos": () => ({
        ok: true,
        queued: overrides.missing ?? 0,
      }),
      "settings.get": () => ({
        id: "singleton",
        libraryRoot: null,
        updatedAt: new Date(0),
        videoDownload: { ...DEFAULT_VIDEO_DOWNLOAD, maxHeight: 720 },
        imageDownload: DEFAULT_IMAGE_DOWNLOAD,
        videoDownloadSources: overrides.videoDownloadSources ?? {},
        imageDownloadSources: {},
      }),
    },
  });
}

async function render(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>{node}</QueryClientProvider>,
    );
  });
  await settle();
}

async function settle() {
  for (let tick = 0; tick < 5; tick += 1) {
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
  }
}

function row(key: string, source = "twitter") {
  return host.querySelector(`#setting-sources-${source}-${key}`);
}

function item(label: string) {
  return [...host.querySelectorAll("button")].find(
    (button) => button.querySelector("h3")?.textContent === label,
  );
}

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

it("shows global values on a source page and locks them while it follows global", async () => {
  stubPond();
  await render(
    <SettingsSectionView
      config={sourceDownloadsSection("twitter")}
      sectionId="sources-twitter"
    />,
  );

  expect(
    row("useGlobal")
      ?.querySelector("[role='switch']")
      ?.getAttribute("aria-checked"),
  ).toBe("true");
  expect(row("useGlobal")?.hasAttribute("data-disabled")).toBe(false);
  expect(row("autoDownload")?.hasAttribute("data-disabled")).toBe(true);
  expect(row("maxLongEdge")?.hasAttribute("data-disabled")).toBe(true);
  expect(row("maxHeight")?.hasAttribute("data-disabled")).toBe(true);
  expect(row("maxHeight")?.textContent).toContain("720p");
});

it("unlocks every row on a custom source, even with auto-download off", async () => {
  stubPond({ videoDownloadSources: { twitter: { maxHeight: 2160 } } });
  await render(
    <SettingsSectionView
      config={sourceDownloadsSection("twitter")}
      sectionId="sources-twitter"
    />,
  );

  expect(row("autoDownload")?.hasAttribute("data-disabled")).toBe(false);
  expect(row("maxLongEdge")?.hasAttribute("data-disabled")).toBe(false);
  expect(row("maxHeight")?.hasAttribute("data-disabled")).toBe(false);
  expect(row("maxHeight")?.textContent).toContain("2160p");
});

async function renderSourcePage(source: ExternalSource) {
  stubPond({ videoDownloadSources: { [source]: {} } });
  await render(
    <SettingsSectionView
      config={sourceDownloadsSection(source)}
      sectionId={`sources-${source}`}
    />,
  );
}

it("keeps YouTube extras and drops image settings on the YouTube page", async () => {
  await renderSourcePage("youtube");

  for (const key of [
    "maxHeight",
    "subtitles",
    "embedChapters",
    "sponsorblockRemove",
  ]) {
    expect(row(key, "youtube")).not.toBeNull();
  }
  for (const key of ["maxLongEdge", "format", "splitPosts"]) {
    expect(row(key, "youtube")).toBeNull();
  }
});

it("drops YouTube-only extras from the Twitter page", async () => {
  await renderSourcePage("twitter");

  for (const key of ["maxLongEdge", "splitPosts", "maxHeight", "videoCodec"]) {
    expect(row(key)).not.toBeNull();
  }
  for (const key of ["subtitles", "embedChapters", "sponsorblockRemove"]) {
    expect(row(key)).toBeNull();
  }
  expect(row("embedMetadata")).not.toBeNull();
});

it("shows only the auto-download switch where videos download directly", async () => {
  await renderSourcePage("pinterest");

  expect(row("autoDownload", "pinterest")).not.toBeNull();
  expect(host.textContent).toContain("Download Missing Videos");
  for (const key of ["maxHeight", "maxFps", "videoCodec", "embedMetadata"]) {
    expect(row(key, "pinterest")).toBeNull();
  }
});

it("drops every video setting where saves never hold a video", async () => {
  await renderSourcePage("unsplash");

  expect(row("maxLongEdge", "unsplash")).not.toBeNull();
  expect(row("splitPosts", "unsplash")).toBeNull();
  expect(row("autoDownload", "unsplash")).toBeNull();
  expect(host.textContent).not.toContain("Download Missing Videos");
});

it("counts the sources and sums up each one's downloads", async () => {
  stubPond({
    videoDownloadSources: {
      youtube: { autoDownload: true, maxHeight: 2160 },
      pinterest: { autoDownload: false },
    },
  });
  await render(<DownloadSources />);

  expect(host.textContent).toContain(`${DOWNLOAD_SOURCE_IDS.length} Sites`);
  expect(item("YouTube")?.textContent).toContain("Custom · videos up to 2160p");
  expect(item("Pinterest")?.textContent).toContain(
    "Custom · images only, up to 2048px",
  );
  expect(item("Reddit")?.textContent).toContain("Uses global settings");
  expect(item("mymind")).toBeUndefined();
  expect(host.querySelector('[aria-label^="Edit "]')).toBeNull();
});

it("opens a source's page from its row", async () => {
  stubPond();
  await render(<DownloadSources />);

  await act(async () => item("YouTube")?.click());

  expect(settingsDialog.get()).toMatchObject({
    open: true,
    section: "sources-youtube",
  });
});

it("downloads missing videos for one source", async () => {
  stubPond({ missing: 12 });
  await render(<MissingVideos source="youtube" />);

  expect(host.textContent).toContain("12 video saves don't have a video file.");
  const button = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Download",
  );
  await act(async () => button?.click());
  await settle();

  expect(window.pond.query).toHaveBeenCalledWith(
    "saves.downloadMissingVideos",
    { source: "youtube" },
  );
  const queued = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Queued",
  );
  expect(queued?.disabled).toBe(true);
});

it("disables the download when every video save has its file", async () => {
  stubPond({ missing: 0 });
  await render(<MissingVideos />);

  expect(host.textContent).toContain("All video saves have a video file.");
  const button = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Download",
  );
  expect(button?.disabled).toBe(true);
});

it("links Use Global Settings back to global download settings", async () => {
  stubPond();
  await render(
    <SettingsSectionView
      config={sourceDownloadsSection("twitter")}
      sectionId="sources-twitter"
    />,
  );

  expect(row("useGlobal")?.textContent).toContain(
    "Switching this off overrides global download settings.",
  );
  const link = [...(row("useGlobal")?.querySelectorAll("button") ?? [])].find(
    (candidate) => candidate.textContent === "global download settings",
  );
  await act(async () => link?.click());
  expect(settingsDialog.get()).toMatchObject({
    open: true,
    section: "downloads",
    hash: null,
  });
});

it("scrolls to videos on Downloads when linking from a video-only site", async () => {
  stubPond();
  await render(
    <SettingsSectionView
      config={sourceDownloadsSection("youtube")}
      sectionId="sources-youtube"
    />,
  );
  const link = [
    ...(row("useGlobal", "youtube")?.querySelectorAll("button") ?? []),
  ].find((candidate) => candidate.textContent === "global download settings");
  await act(async () => link?.click());
  expect(settingsDialog.get()).toMatchObject({
    open: true,
    section: "downloads",
    hash: "videos",
  });
});
