import { RawImage } from "@huggingface/transformers";
import { describe, expect, it } from "vitest";
import { decodePicture, resizePicture } from "./picture-pixels";

/** Fine detail in every direction, partly see-through, so any other way of blending pixels shows. */
async function picture(type: string): Promise<Blob> {
  const canvas = new OffscreenCanvas(613, 407);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  for (let index = 0; index < 900; index += 1) {
    context.fillStyle = `hsl(${(index * 47) % 360} 80% ${20 + (index % 60)}% / ${0.3 + (index % 7) / 10})`;
    context.fillRect((index * 97) % 613, (index * 61) % 407, 41, 3);
    context.fillRect((index * 53) % 613, (index * 31) % 407, 1, 23);
  }
  return canvas.convertToBlob({ type });
}

describe("picture pixels", () => {
  it.each(["image/png", "image/jpeg"])(
    "decodes %s to the pixels transformers.js reads",
    async (type) => {
      const blob = await picture(type);
      const own = await decodePicture(blob);
      const theirs = await RawImage.fromBlob(blob);
      expect(own.size).toEqual(theirs.size);
      expect(own.data).toEqual(theirs.data);
    },
  );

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

  it("keeps the pixels of a picture that already has the size", async () => {
    const image = (await decodePicture(await picture("image/png"))).rgb();
    const same = resizePicture(image, image.width, image.height);
    expect(same.channels).toBe(3);
    expect(same.data).toEqual(image.data);
  });
});
