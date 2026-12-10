import { Input } from "@pond/ui";
import { useState } from "react";
import styles from "./styles.module.css";

interface RangeValueProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  onValueChange: (next: number) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

/**
 * The typed value beside a settings slider: plain text that becomes a field on hover and focus, sized to the longest of `min` and `max`.
 * Typing edits a draft that saves on Enter or when the field loses focus, so a half-typed number never applies.
 */
export function RangeValue({
  min,
  max,
  value,
  onValueChange,
  ...props
}: RangeValueProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const chars = Math.max(String(min).length, String(max).length);

  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const next = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(next) && next !== value) {
      onValueChange(next);
    }
  };

  return (
    <Input.Root className={styles.root} size="sm" variant="borderless">
      <Input.Field
        {...props}
        className={styles.field}
        type="number"
        min={min}
        max={max}
        value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape" && draft !== null) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(null);
          }
        }}
        style={{
          width: `calc(${chars}ch + var(--input-padding-start) + var(--input-padding-end))`,
        }}
      />
    </Input.Root>
  );
}
