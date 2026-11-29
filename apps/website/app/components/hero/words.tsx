import type { CSSProperties } from "react";
import styles from "./styles.module.css";

interface WordVars extends CSSProperties {
  "--word": number;
}

function wordVars(index: number): WordVars {
  return { "--word": index };
}

/**
 * A line of the title split into words, each its own box, so they can rise in one after another.
 * `from` numbers the first word, so a second line carries on from the first.
 */
export function Words({ text, from = 0 }: { text: string; from?: number }) {
  const words = text.split(" ");
  return words.map((word, index) => (
    <span key={`${from + index}-${word}`}>
      <span className={styles.word} style={wordVars(from + index)}>
        {word}
      </span>
      {index < words.length - 1 ? " " : null}
    </span>
  ));
}
