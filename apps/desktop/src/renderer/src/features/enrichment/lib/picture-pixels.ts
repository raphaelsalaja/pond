import { RawImage } from "@huggingface/transformers";

/** The same pixels as `RawImage.fromBlob`, from a canvas in normal memory: the GPU process keeps a copy of any other. */
export async function decodePicture(blob: Blob): Promise<RawImage> {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d", {
    willReadFrequently: true,
  });
  if (!context) throw new Error("No 2D canvas to read a picture with");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  return new RawImage(data, width, height, 4);
}

/**
 * Resizes without a canvas. `RawImage.resize` draws on the GPU, which is sent the whole picture and
 * keeps it until it is collected. GPUs blend in 256ths, so doing the same here puts no colour more
 * than one level away from theirs. A canvas in normal memory blends more coarsely, enough to move
 * the vectors.
 */
export function resizePicture(
  image: RawImage,
  width: number,
  height: number,
): RawImage {
  const { data, channels } = image;
  const columns = samples(image.width, width, channels);
  const rows = samples(image.height, height, image.width * channels);
  const resized = new Uint8ClampedArray(width * height * channels);
  const blend = (first: number, second: number, share: number) =>
    (data[first] ?? 0) * (256 - share) + (data[second] ?? 0) * share;
  let next = 0;
  for (const row of rows) {
    for (const column of columns) {
      for (let channel = 0; channel < channels; channel += 1) {
        const left = column.first + channel;
        const right = column.second + channel;
        const above = blend(row.first + left, row.first + right, column.share);
        const below = blend(
          row.second + left,
          row.second + right,
          column.share,
        );
        resized[next] =
          (above * (256 - row.share) + below * row.share + 32_768) >> 16;
        next += 1;
      }
    }
  }
  return new RawImage(resized, width, height, channels);
}

/** The pixels either side of each place to sample, `step` values apart, and how far it is to the second in 256ths. */
function samples(from: number, to: number, step: number) {
  return Array.from({ length: to }, (_, index) => {
    const place = Math.round((((index + 0.5) * from) / to - 0.5) * 256);
    const pixel = Math.floor(place / 256);
    return {
      first: Math.max(0, pixel) * step,
      second: Math.min(from - 1, pixel + 1) * step,
      share: place - pixel * 256,
    };
  });
}
