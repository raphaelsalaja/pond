import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BlurHash } from "./";

const FADE = 200;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.setProperty("--ds-duration-snap", `${FADE}ms`);
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(covered: boolean): Promise<HTMLCanvasElement> {
  await act(async () => {
    root.render(
      <BlurHash hash="LEHV6nWB2yk8pyo0adR*.7kCMdnj" covered={covered} />,
    );
  });
  const canvas = host.querySelector("canvas");
  if (!canvas) throw new Error("Missing placeholder");
  return canvas;
}

it("stays drawn while its image fades in, then stops being drawn", async () => {
  const canvas = await render(false);
  const drawn = () => canvas.checkVisibility({ visibilityProperty: true });
  expect(drawn()).toBe(true);

  await render(true);
  const [fade] = canvas.getAnimations();
  if (!fade) throw new Error("Missing the wait for the image to fade in");
  fade.pause();
  fade.currentTime = FADE - 1;
  expect(drawn()).toBe(true);
  expect(getComputedStyle(canvas).opacity).toBe("1");

  fade.finish();
  expect(drawn()).toBe(false);

  await render(false);
  expect(drawn()).toBe(true);
});
