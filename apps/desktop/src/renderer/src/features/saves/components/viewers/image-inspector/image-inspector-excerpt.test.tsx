import { PrefsSchema } from "@pond/schema";
import type { ExcerptMediaInput, ExcerptView } from "@shared/excerpt-contracts";
import { act } from "react";
import { expect, it } from "vitest";
import { openExcerpt } from "@/features/excerpts";
import type { Save } from "@/features/saves/types";
import { bridge } from "@/shared/test/pond-bridge";
import {
  IMAGE_INSPECTOR_SAVE,
  setupImageInspectorTest,
} from "./image-inspector-test-harness";

const inspector = setupImageInspectorTest();

const SAVE: Save = {
  ...IMAGE_INSPECTOR_SAVE,
  rotate: 0,
  flipX: false,
  crop: null,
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

const ID = "01JD0000000000000000000000";

function regionView(): ExcerptView {
  return {
    excerpt: {
      id: ID,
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
}

it("keeps the crop as an Excerpt of the image and leaves crop mode", async () => {
  const sent: Array<ExcerptMediaInput> = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "excerpts.createMedia": (input) => {
        sent.push(input);
        return { ok: true, excerpt: regionView() };
      },
    },
  });
  await inspector.render(SAVE);
  await act(async () => inspector.button("Crop").click());
  const frame = inspector.prepareFrame();
  await act(async () => {
    for (const [type, x] of [
      ["pointerdown", 100],
      ["pointermove", 300],
      ["pointerup", 300],
    ] as const) {
      frame.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          button: 0,
          clientX: x,
          clientY: x,
        }),
      );
    }
  });
  await act(async () => inspector.button("Make Excerpt").click());

  expect(sent).toHaveLength(1);
  const [input] = sent;
  expect(input?.kind).toBe("image-region");
  expect(input).toMatchObject({ sourceId: SAVE.id, asset: "reference.jpg" });
  expect(
    inspector.host
      .querySelector("[data-background]")
      ?.getAttribute("data-mode"),
  ).toBe("view");
});

it("marks the kept region when the image opens from its Excerpt", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "excerpts.get": () => regionView(),
    },
  });
  await act(async () => openExcerpt(ID));
  await inspector.render(SAVE);
  const mark = inspector.host.querySelector<HTMLElement>(
    "[class*='excerpt-mark']",
  );
  expect(mark?.style.left).toBe("25%");
  expect(mark?.style.top).toBe("50%");
  expect(mark?.style.width).toBe("25%");
});
