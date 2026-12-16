import { PrefsSchema } from "@pond/schema";
import type { ExcerptView } from "@shared/excerpt-contracts";
import { act } from "react";
import { expect, it } from "vitest";
import { openExcerpt } from "@/features/excerpts";
import type { Save } from "@/features/saves/types";
import { hiddenByFill } from "@/shared/test/hidden-by-fill";
import { bridge } from "@/shared/test/pond-bridge";
import {
  IMAGE_INSPECTOR_SAVE,
  setupImageInspectorTest,
} from "./image-inspector-test-harness";

const inspector = setupImageInspectorTest();

const SAVE: Save = {
  ...IMAGE_INSPECTOR_SAVE,
  files: [
    {
      kind: "original",
      path: "reference.jpg",
      size: 10,
      sha256: "a".repeat(64),
      mimeType: "image/jpeg",
      width: 400,
      height: 400,
    },
  ],
};

const REGION: ExcerptView = {
  excerpt: {
    id: "01JD0000000000000000000000",
    version: 1,
    kind: "image-region",
    source: SAVE.id,
    asset: "reference.jpg",
    sourceTitle: "Reference",
    sourceSha256: "a".repeat(64),
    capturedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    actor: "user",
    comments: [],
    selector: { rect: { x: 0.25, y: 0.5, w: 0.25, h: 0.125 }, frameIndex: 0 },
    body: "",
  },
  state: "intact",
  match: null,
  sourceTitle: "Reference",
};

it("keeps the image visible under a kept region in every theme", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "excerpts.get": () => REGION,
    },
  });
  await act(async () => openExcerpt(REGION.excerpt.id));
  await inspector.render(SAVE);
  const mark = inspector.host.querySelector("[class*='excerpt-mark']");
  if (!mark) throw new Error("No mark on the kept region");
  expect(
    hiddenByFill({ region: () => getComputedStyle(mark).backgroundColor }),
  ).toEqual([]);
});
