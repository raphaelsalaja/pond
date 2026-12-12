import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SettingsSectionView } from "@/features/settings/components/engine";
import type { SectionConfig } from "@/features/settings/components/engine";
import { imagesSection } from "@/features/settings/lib/config-images";
import { sourceDownloadsSection } from "@/features/settings/lib/config-source-downloads";
import { videosSection } from "@/features/settings/lib/config-videos";
import {
  DEFAULT_IMAGE_DOWNLOAD,
  DEFAULT_VIDEO_DOWNLOAD,
} from "@/features/settings/lib/section-types";
import { bridge } from "@/shared/test/pond-bridge";

let host: HTMLDivElement;
let root: Root;
let failing: boolean;

beforeEach(() => {
  failing = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  bridge.use({
    query: {
      "saves.missingVideoCount": () => ({ count: 0 }),
      "settings.get": () => {
        if (failing) throw new Error("database is locked");
        return {
          id: "singleton",
          libraryRoot: null,
          updatedAt: new Date(0),
          videoDownload: DEFAULT_VIDEO_DOWNLOAD,
          imageDownload: DEFAULT_IMAGE_DOWNLOAD,
          videoDownloadSources: {},
          imageDownloadSources: {},
        };
      },
    },
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(config: SectionConfig) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <SettingsSectionView config={config} />
      </QueryClientProvider>,
    ),
  );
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

function errors(): Array<string> {
  return [...host.querySelectorAll('[role="alert"]')].map(
    (node) => node.textContent ?? "",
  );
}

it("shows an error row with Try Again when image settings fail to load", async () => {
  await render(imagesSection);
  await settle();
  expect(host.textContent).toContain("Couldn't Load Download Settings");
  expect(host.textContent).not.toContain("Resolution");
  failing = false;
  const retry = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Try Again",
  );
  if (!retry) throw new Error("Missing Try Again");
  await act(async () => retry.click());
  await settle();
  expect(host.textContent).toContain("Resolution");
  expect(host.textContent).not.toContain("Couldn't Load Download Settings");
});

it("shows the error row instead of default video settings", async () => {
  await render(videosSection);
  await settle();
  expect(errors()).toHaveLength(1);
  expect(host.textContent).not.toContain("Download Videos Automatically");
  expect(host.textContent).not.toContain("Maximum Resolution");
});

it("shows one error row on a source page with images and videos", async () => {
  await render(sourceDownloadsSection("twitter"));
  await settle();
  expect(errors()).toHaveLength(1);
  expect(host.textContent).not.toContain("Use Global Settings");
});
