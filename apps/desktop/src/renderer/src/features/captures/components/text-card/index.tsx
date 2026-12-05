import type { TextCardData } from "@shared/text-card";
import { MarkdownPreview } from "@/shared/components/markdown-preview";
import styles from "./styles.module.css";

export function TextCard({
  data,
  scheme,
}: {
  data: TextCardData;
  scheme: "light" | "dark";
}) {
  return (
    <div className={styles.card} data-scheme={scheme}>
      {data.markdown ? (
        <MarkdownPreview
          className={styles.markdown}
          markdown={data.text}
          maxBlocks={16}
        />
      ) : (
        <p className={styles.body}>{data.text}</p>
      )}
    </div>
  );
}
