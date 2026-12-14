import type { Excerpt } from "@shared/excerpt-contracts";
import { useCallback } from "react";
import { MarkdownPreview } from "@/shared/components/markdown-preview";
import { excerptImageUrl } from "../../lib/excerpt-files";
import styles from "./styles.module.css";

/** An Excerpt's snapshot as it was kept, with the images it carries. */
export function ExcerptSnapshot({
  excerpt,
  maxBlocks = 48,
  className,
}: {
  excerpt: Pick<Excerpt, "id" | "body">;
  maxBlocks?: number;
  className?: string;
}) {
  const resolveImage = useCallback(
    (url: string) => excerptImageUrl(excerpt.id, decodeURI(url)),
    [excerpt.id],
  );
  return (
    <MarkdownPreview
      markdown={excerpt.body}
      maxBlocks={maxBlocks}
      resolveImage={resolveImage}
      className={className ? `${styles.root} ${className}` : styles.root}
    />
  );
}
