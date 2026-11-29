import Image from "next/image";
import type { StaticImageData } from "next/image";
import ui from "./ui.module.css";

/**
 * A Save's thumbnail in a list row. The slot is square, so the words beside it line up, but the
 * image keeps its own shape inside it and is never cropped.
 */
export function Thumb({
  src,
  size = 36,
}: {
  src: StaticImageData;
  size?: number;
}) {
  return (
    <span className={ui.thumbSlot} style={{ width: size, height: size }}>
      <Image className={ui.thumb} src={src} alt="" sizes={`${size * 2}px`} />
    </span>
  );
}
