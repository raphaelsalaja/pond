import { Input } from "@pond/ui";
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

/** The typed value beside a settings slider: plain text that becomes a field on hover and focus, sized to the longest of `min` and `max`. */
export function RangeValue({
  min,
  max,
  value,
  onValueChange,
  ...props
}: RangeValueProps) {
  const chars = Math.max(String(min).length, String(max).length);
  return (
    <Input.Root className={styles.root} size="sm" variant="borderless">
      <Input.Field
        {...props}
        className={styles.field}
        type="number"
        min={min}
        max={max}
        value={String(value)}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) onValueChange(next);
        }}
        style={{
          width: `calc(${chars}ch + var(--input-padding-start) + var(--input-padding-end))`,
        }}
      />
    </Input.Root>
  );
}
