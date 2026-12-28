import { RawImage } from "@huggingface/transformers";
import { DEFAULT_PREFS } from "@pond/schema";
import { mediaEmbeddingVersion } from "@shared/embeddings";
import { describe, expect, it, vi } from "vitest";
import type { Save } from "@/features/saves/types";
import { resizePicture } from "../picture-pixels";
import {
  createMediaEmbeddingEnricher,
  MEDIA_EMBEDDING_AUDIO_OPTIONS,
  MEDIA_EMBEDDING_VIDEO_OPTIONS,
} from "./media-embedding";
import type { MediaEmbeddingDependencies } from "./media-embedding";

function save(
  mediaType: Save["mediaType"],
  path: string,
  mimeType: string,
  clipModel: string | null = null,
): Save {
  return {
    id: `save-${mediaType}`,
    source: "local",
    sourceId: `source-${mediaType}`,
    url: "",
    title: null,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType,
    files: [
      {
        kind: "media",
        path,
        sha256: "hash",
        size: 1,
        mimeType,
      },
    ],
    tags: [],
    status: "complete",
    clipModel,
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
  };
}

function image(value = 10): RawImage {
  return new RawImage(
    new Uint8ClampedArray([value, value, value, 255]),
    1,
    1,
    4,
  );
}

function unitVector(index: number): Float32Array {
  const vector = new Float32Array(768);
  vector[index] = 1;
  return vector;
}

function dependencies(
  overrides: Partial<MediaEmbeddingDependencies> = {},
): MediaEmbeddingDependencies {
  return {
    loadImage: async () => image(),
    decodeAudio: async () => new Float32Array([0.25]),
    sampleVideo: async () => ({
      duration: 2,
      frames: [
        { image: image(10), timestamp: 0 },
        { image: image(20), timestamp: 1 },
      ],
    }),
    embedImage: async () => unitVector(0),
    embedAudio: async () => unitVector(0),
    embedVideoFrames: async () => unitVector(0),
    labelPicture: async () => ["vintage"],
    persist: async () => {},
    ...overrides,
  };
}

describe("media embedding enricher", () => {
  it("indexes stale image, audio, and video Saves but not documents", () => {
    const enricher = createMediaEmbeddingEnricher(dependencies());

    expect(enricher.eligible(save("image", "image.jpg", "image/jpeg"))).toBe(
      true,
    );
    expect(enricher.eligible(save("audio", "audio.wav", "audio/wav"))).toBe(
      true,
    );
    expect(enricher.eligible(save("video", "video.mp4", "video/mp4"))).toBe(
      true,
    );
    expect(
      enricher.eligible(save("document", "document.pdf", "application/pdf")),
    ).toBe(false);
    expect(
      enricher.eligible(
        save("image", "image.jpg", "image/jpeg", mediaEmbeddingVersion()),
      ),
    ).toBe(false);
  });

  it.each<Save["source"]>(["twitter", "web", "local"])(
    "waits for a %s video that has only its poster so far",
    (source) => {
      const enricher = createMediaEmbeddingEnricher(dependencies());
      const posted = {
        ...save("video", "poster.jpg", "image/jpeg"),
        source,
      };

      expect(enricher.eligible(posted)).toBe(false);
      expect(
        enricher.eligible({
          ...posted,
          files: [
            ...posted.files,
            ...save("video", "video.mp4", "video/mp4").files,
          ],
        }),
      ).toBe(true);
    },
  );

  it("decodes bounded mono audio and persists one vector", async () => {
    const deps = dependencies();
    const decodeAudio = vi.spyOn(deps, "decodeAudio");
    const persist = vi.spyOn(deps, "persist");
    const enricher = createMediaEmbeddingEnricher(deps);

    await expect(
      enricher.run(save("audio", "audio.wav", "audio/wav")),
    ).resolves.toEqual({
      optimistic: { clipModel: mediaEmbeddingVersion() },
    });
    expect(decodeAudio).toHaveBeenCalledWith(
      expect.stringMatching(/^pond:\/\//),
      MEDIA_EMBEDDING_AUDIO_OPTIONS,
    );
    expect(persist).toHaveBeenCalledWith(
      "save-audio",
      unitVector(0),
      mediaEmbeddingVersion(),
    );
  });

  it("samples video at the bounded contract and normalized-means frame and audio vectors", async () => {
    const events: Array<string> = [];
    const persisted: Array<Float32Array> = [];
    const deps = dependencies({
      embedVideoFrames: async () => {
        events.push("video");
        return unitVector(0);
      },
      embedAudio: async () => {
        events.push("audio");
        return unitVector(1);
      },
      persist: async (_id, vector) => {
        persisted.push(vector);
      },
    });
    const sampleVideo = vi.spyOn(deps, "sampleVideo");
    const enricher = createMediaEmbeddingEnricher(deps);

    await enricher.run(save("video", "video.mp4", "video/mp4"));

    expect(sampleVideo).toHaveBeenCalledWith(
      expect.stringMatching(/^pond:\/\//),
      MEDIA_EMBEDDING_VIDEO_OPTIONS,
    );
    expect(events).toEqual(["video", "audio"]);
    const [written] = persisted;
    expect(written?.[0]).toBeCloseTo(Math.SQRT1_2);
    expect(written?.[1]).toBeCloseTo(Math.SQRT1_2);
    expect(written).toHaveLength(768);
  });

  describe("style labels", () => {
    const prefs = { ...DEFAULT_PREFS.ai, enableAesthetic: true };
    const picture = save("image", "image.jpg", "image/jpeg");
    const model = mediaEmbeddingVersion();
    const unlabeled = { optimistic: { clipModel: model } };

    it("labels a picture from the vector it just made", async () => {
      const deps = dependencies({ embedImage: async () => unitVector(3) });
      const labelPicture = vi.spyOn(deps, "labelPicture");
      const labels = { aesthetic: ["vintage"], aestheticModel: model };
      await expect(
        createMediaEmbeddingEnricher(deps).run(picture, prefs),
      ).resolves.toEqual({
        derived: labels,
        optimistic: { clipModel: model, ...labels },
      });
      expect(labelPicture).toHaveBeenCalledWith(unitVector(3));
    });

    it.each<[string, Save, typeof prefs]>([
      ["labels are off", picture, { ...prefs, enableAesthetic: false }],
      [
        "the picture is labeled already",
        { ...picture, aestheticModel: model },
        prefs,
      ],
      ["the Save is a video", save("video", "v.mp4", "video/mp4"), prefs],
      ["the Save is a song", save("audio", "a.wav", "audio/wav"), prefs],
    ])("makes no labels when %s", async (_, target, ai) => {
      await expect(
        createMediaEmbeddingEnricher(dependencies()).run(target, ai),
      ).resolves.toEqual(unlabeled);
    });

    it("keeps the vector when labeling fails", async () => {
      const deps = dependencies({
        labelPicture: async () => {
          throw new Error("inference failed");
        },
      });
      await expect(
        createMediaEmbeddingEnricher(deps).run(picture, prefs),
      ).resolves.toEqual(unlabeled);
    });
  });

  it("preserves the stored vector and model when inference fails", async () => {
    const oldVector = unitVector(2);
    const oldModel = "old-media-model";
    const deps = dependencies({
      embedAudio: async () => {
        throw new Error("inference failed");
      },
    });
    const persist = vi.spyOn(deps, "persist");
    const enricher = createMediaEmbeddingEnricher(deps);
    const target = {
      ...save("audio", "audio.wav", "audio/wav", oldModel),
      clipEmbedding: Array.from(oldVector),
    };

    await expect(enricher.run(target)).rejects.toThrow("inference failed");
    expect(persist).not.toHaveBeenCalled();
    expect(target.clipEmbedding).toEqual(Array.from(oldVector));
    expect(target.clipModel).toBe(oldModel);
  });
});

describe("resizePicture", () => {
  it("blends the four nearest pixels of each colour", () => {
    const image = new RawImage(
      Uint8Array.from([0, 100, 200, 0, 100, 60, 0, 200]),
      2,
      2,
      2,
    );
    const resized = resizePicture(image, 4, 1);
    expect(resized.size).toEqual([4, 1]);
    expect([...resized.data]).toEqual([50, 80, 63, 85, 88, 95, 100, 100]);
  });
});
