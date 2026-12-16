import { useLayoutEffect, useRef } from "react";
import { decodeBlurhash } from "./decode";
import styles from "./styles.module.css";

/** Hashes carry 4×3 components, so 16 px holds every detail once the canvas is smoothed up to card size. */
const SIZE = 16;
const CACHE_LIMIT = 500;

/** Virtualized cards remount while scrolling, so decoded hashes outlive the card. */
const decoded = new Map<string, ImageData | null>();

function decodeHash(hash: string): ImageData | null {
  if (decoded.has(hash)) return decoded.get(hash) ?? null;
  let image: ImageData | null;
  try {
    image = new ImageData(SIZE, SIZE);
    image.data.set(decodeBlurhash(hash, SIZE));
  } catch {
    image = null;
  }
  if (decoded.size >= CACHE_LIMIT) {
    const oldest = decoded.keys().next().value;
    if (oldest !== undefined) decoded.delete(oldest);
  }
  decoded.set(hash, image);
  return image;
}

/**
 * `covered` keeps the placeholder mounted under its decoded image until the image has faded in,
 * so no frame between the two shows an empty card.
 */
export function BlurHash({
  hash,
  covered = false,
}: {
  hash: string;
  covered?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const image = decodeHash(hash);
    if (image) ctx.putImageData(image, 0, 0);
    else ctx.clearRect(0, 0, SIZE, SIZE);
  }, [hash]);

  return (
    <canvas
      ref={canvasRef}
      width={SIZE}
      height={SIZE}
      className={styles.hash}
      data-covered={covered ? "" : undefined}
      aria-hidden
    />
  );
}
