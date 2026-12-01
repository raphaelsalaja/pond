import { BlurHash } from "@/features/saves/components/card/media/blur-hash";
import { useImageReady } from "@/features/saves/components/card/media/lib/use-image-ready";
import type { Save } from "@/features/saves/types";
import styles from "./styles.module.css";

/** A small thumbnail that shows the Save's blurhash until the image decodes, like the cards do. */
export function BlurHashImage({
  src,
  hash,
  onReady,
  onBroken,
}: {
  src: string;
  hash: Save["blurhash"];
  onReady?: (image: HTMLImageElement) => void;
  onBroken?: () => void;
}) {
  const { ref, loaded, onLoad, onError } = useImageReady(
    src,
    onReady,
    onBroken,
  );
  return (
    <>
      {hash && !loaded ? <BlurHash hash={hash} /> : null}
      <img
        ref={ref}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className={styles.image}
        data-loaded={!hash || loaded ? "true" : "false"}
        onLoad={onLoad}
        onError={onError}
      />
    </>
  );
}
