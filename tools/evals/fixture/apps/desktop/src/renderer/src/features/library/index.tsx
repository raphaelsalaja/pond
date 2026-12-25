import type { SaveKind } from "@pond/schema";
import { EmptyState } from "@pond/ui";
import { ImageIcon } from "@pond/icons";
import styles from "./styles.module.css";

interface LibraryProps {
  saves: { id: string; title: string; kind: SaveKind }[];
}

export function Library({ saves }: LibraryProps) {
  if (saves.length === 0) {
    return <EmptyState icon={ImageIcon} title="No Saves" description="Copy a link or drop a file to add one." />;
  }
  return (
    <section className={styles.grid}>
      <p className={styles.count}>{saves.length} items</p>
      {saves.map((save) => (
        <article key={save.id}>{save.title}</article>
      ))}
    </section>
  );
}
