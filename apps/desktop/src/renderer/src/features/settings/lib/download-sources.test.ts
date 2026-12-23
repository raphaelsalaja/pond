import { DOWNLOAD_SOURCE_IDS, EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { describe, expect, it } from "vitest";
import {
  hasSourceOverrides,
  imageDownloadValues,
  missingVideosDescription,
  queuedVideosTitle,
  sourceDownloadControls,
  sourceDownloadSummary,
  sourceSectionId,
  videoDownloadValues,
} from "./download-sources";
import type { DownloadControls } from "./download-sources";
import {
  DEFAULT_IMAGE_DOWNLOAD,
  DEFAULT_VIDEO_DOWNLOAD,
} from "./section-types";
import type { DownloadSettings } from "./section-types";

const settings: DownloadSettings = {
  videoDownload: { ...DEFAULT_VIDEO_DOWNLOAD, maxHeight: 720 },
  imageDownload: { ...DEFAULT_IMAGE_DOWNLOAD, format: "webp" },
  videoDownloadSources: {
    youtube: { autoDownload: true, maxHeight: 2160 },
    tiktok: {},
  },
  imageDownloadSources: { pinterest: { format: "png" } },
};

describe("download values", () => {
  it("uses the global values without a source", () => {
    expect(videoDownloadValues(settings)).toEqual({
      ...settings.videoDownload,
      followsGlobal: false,
    });
    expect(imageDownloadValues(settings)).toEqual({
      ...settings.imageDownload,
      followsGlobal: false,
    });
  });

  it("merges a source override over the global values", () => {
    expect(videoDownloadValues(settings, "youtube")).toMatchObject({
      autoDownload: true,
      maxHeight: 2160,
      videoCodec: DEFAULT_VIDEO_DOWNLOAD.videoCodec,
      followsGlobal: false,
    });
    expect(imageDownloadValues(settings, "pinterest")).toMatchObject({
      format: "png",
      maxLongEdge: DEFAULT_IMAGE_DOWNLOAD.maxLongEdge,
      followsGlobal: false,
    });
  });

  it("shows global values on a source that follows global", () => {
    expect(videoDownloadValues(settings, "reddit")).toEqual({
      ...settings.videoDownload,
      followsGlobal: true,
    });
    expect(imageDownloadValues(settings, "reddit")).toEqual({
      ...settings.imageDownload,
      followsGlobal: true,
    });
  });

  it("unlocks both kinds when only one kind has an override", () => {
    expect(videoDownloadValues(settings, "pinterest")).toEqual({
      ...settings.videoDownload,
      followsGlobal: false,
    });
    expect(imageDownloadValues(settings, "youtube").followsGlobal).toBe(false);
  });

  it("treats an empty override as custom with global values", () => {
    expect(videoDownloadValues(settings, "tiktok")).toEqual({
      ...settings.videoDownload,
      followsGlobal: false,
    });
  });
});

describe("source status", () => {
  it("detects sources with overrides of either kind", () => {
    expect(hasSourceOverrides(settings, "youtube")).toBe(true);
    expect(hasSourceOverrides(settings, "pinterest")).toBe(true);
    expect(hasSourceOverrides(settings, "tiktok")).toBe(true);
    expect(hasSourceOverrides(settings, "reddit")).toBe(false);
  });

  it("names the child settings section under Harvesting", () => {
    expect(sourceSectionId("youtube")).toBe("sources-youtube");
  });
});

describe("missing video copy", () => {
  it("counts video saves without a video file", () => {
    expect(missingVideosDescription(0)).toBe(
      "All video saves have a video file.",
    );
    expect(missingVideosDescription(1)).toBe(
      "1 video save doesn't have a video file.",
    );
    expect(missingVideosDescription(12)).toBe(
      "12 video saves don't have a video file.",
    );
  });

  it("titles the queued toast", () => {
    expect(queuedVideosTitle(0)).toBe("No videos to download");
    expect(queuedVideosTitle(1)).toBe("Downloading 1 video");
    expect(queuedVideosTitle(5)).toBe("Downloading 5 videos");
  });
});

type Control = keyof DownloadControls;

/**
 * Every Source page shows exactly these settings. Change a row only after
 * checking how ingest reads that setting for the Source.
 */
const SOURCE_CONTROLS: Record<ExternalSource, ReadonlyArray<Control>> = {
  twitter: ["images", "split", "videos", "ytDlp"],
  instagram: ["images", "split", "videos", "ytDlp"],
  pinterest: ["images", "videos"],
  arena: ["images", "videos", "ytDlp", "chapters", "subtitles", "sponsorblock"],
  cosmos: [
    "images",
    "videos",
    "ytDlp",
    "chapters",
    "subtitles",
    "sponsorblock",
  ],
  tiktok: ["images", "split", "videos", "ytDlp", "subtitles"],
  youtube: ["videos", "ytDlp", "chapters", "subtitles", "sponsorblock"],
  reddit: ["images", "split", "videos", "ytDlp"],
  threads: ["images", "split", "videos"],
  github: ["images"],
  substack: ["images"],
  tumblr: ["images", "split", "videos"],
  savee: ["images", "videos"],
  behance: ["images", "split"],
  vimeo: ["videos", "ytDlp", "chapters", "subtitles"],
  dribbble: ["images", "split", "videos"],
  unsplash: ["images"],
  bluesky: ["images", "split", "videos", "ytDlp"],
  marked: ["images", "split", "videos"],
  linkedin: ["images", "split"],
  facebook: ["images", "split", "videos", "ytDlp"],
  mymind: [],
};

const CONTROLS: ReadonlyArray<Control> = [
  "images",
  "split",
  "videos",
  "ytDlp",
  "chapters",
  "subtitles",
  "sponsorblock",
];

function shownControls(source: ExternalSource): Array<Control> {
  const controls = sourceDownloadControls(source);
  return CONTROLS.filter((control) => controls[control]);
}

describe("source download controls", () => {
  it.each(EXTERNAL_SOURCE_IDS)(
    "shows %s only what reaches its saves",
    (source) => {
      expect(shownControls(source)).toEqual(SOURCE_CONTROLS[source]);
    },
  );

  it("gives every source a page except mymind, which no save keeps", () => {
    expect(
      EXTERNAL_SOURCE_IDS.filter((s) => !DOWNLOAD_SOURCE_IDS.includes(s)),
    ).toEqual(["mymind"]);
  });
});

function summary(
  source: ExternalSource,
  video: DownloadSettings["videoDownloadSources"] = {},
  image: DownloadSettings["imageDownloadSources"] = {},
) {
  return sourceDownloadSummary(
    {
      videoDownload: DEFAULT_VIDEO_DOWNLOAD,
      imageDownload: DEFAULT_IMAGE_DOWNLOAD,
      videoDownloadSources: video,
      imageDownloadSources: image,
    },
    source,
  );
}

describe("source download summary", () => {
  it("says when a source follows global", () => {
    expect(summary("reddit")).toBe("Uses global settings");
  });

  it("names the video quality a custom source downloads", () => {
    expect(
      summary("youtube", { youtube: { autoDownload: true, maxHeight: 720 } }),
    ).toBe("Custom · videos up to 720p");
    expect(
      summary("youtube", { youtube: { autoDownload: true, maxHeight: null } }),
    ).toBe("Custom · videos at best quality");
    expect(summary("pinterest", { pinterest: { autoDownload: true } })).toBe(
      "Custom · downloads videos",
    );
  });

  it("falls back to images when a custom source downloads no videos", () => {
    expect(summary("youtube", { youtube: { autoDownload: false } })).toBe(
      "Custom · videos off",
    );
    expect(summary("twitter", {}, { twitter: { maxLongEdge: 4096 } })).toBe(
      "Custom · images only, up to 4096px",
    );
    expect(summary("twitter", {}, { twitter: { maxLongEdge: null } })).toBe(
      "Custom · images only, full size",
    );
  });

  it("leaves videos out where a source holds none", () => {
    expect(summary("github", {}, { github: { maxLongEdge: 1024 } })).toBe(
      "Custom · images up to 1024px",
    );
    expect(summary("github", {}, { github: { maxLongEdge: null } })).toBe(
      "Custom · full-size images",
    );
  });
});
