const MIN_JPEG_BYTES = 4096;
const MARKER = 0xff;
const START_OF_IMAGE = 0xd8;
const END_OF_IMAGE = 0xd9;

export function extractRawPreviewJpeg(container: Buffer): Buffer | null {
  let last: Buffer | null = null;
  let start = findMarker(container, START_OF_IMAGE, 0);
  while (start >= 0) {
    if (container[start + 2] !== MARKER) {
      start = findMarker(container, START_OF_IMAGE, start + 2);
      continue;
    }
    const end = findMarker(container, END_OF_IMAGE, start + 3);
    if (end < 0) break;
    const next = end + 2;
    if (next - start >= MIN_JPEG_BYTES) last = container.subarray(start, next);
    start = findMarker(container, START_OF_IMAGE, next);
  }
  return last;
}

/** Looks for the code rather than the 0xff before it, because bright areas of an uncompressed photo are full of 0xff. */
function findMarker(container: Buffer, code: number, from: number): number {
  let index = container.indexOf(code, from + 1);
  while (index >= 0) {
    if (container[index - 1] === MARKER) return index - 1;
    index = container.indexOf(code, index + 1);
  }
  return -1;
}
