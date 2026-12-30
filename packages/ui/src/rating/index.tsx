import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { IconStar } from "@pond/icons";
import { clsx as cn } from "clsx";
import type { KeyboardEvent, MouseEvent } from "react";
import styles from "./styles.module.css";

const STARS = [1, 2, 3, 4, 5] as const;
const MAX = STARS.length;

/** Shortcuts on top of the radio group's own arrow keys. */
export function nextRating(key: string): number | null {
  if (key === "Home") return 1;
  if (key === "End") return MAX;
  if (key === "Delete" || key === "Backspace" || key === "0") return 0;
  const digit = Number(key);
  return Number.isInteger(digit) && digit >= 1 && digit <= MAX ? digit : null;
}

interface RatingProps extends Omit<
  React.ComponentPropsWithoutRef<"div">,
  "onChange" | "defaultValue"
> {
  /** `null` is a mixed value, such as several saves with different ratings. */
  value: number | null;
  onValueChange: (value: number) => void;
  size?: "sm" | "md";
  /** Shows the stars but takes no clicks or keys, such as while a change is being sent. */
  disabled?: boolean;
}

export function Rating({
  value,
  onValueChange,
  size = "md",
  disabled,
  className,
  onKeyDown,
  onMouseDown,
  ...props
}: RatingProps) {
  const current = value ?? 0;
  /** A click picks a star without taking focus, so the list or grid that had it keeps its arrow keys. */
  const press = (event: MouseEvent<HTMLDivElement>) => {
    onMouseDown?.(event);
    event.preventDefault();
  };
  const jump = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    const next = nextRating(event.key);
    if (disabled || next === null || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    onValueChange(next);
    event.currentTarget
      .querySelectorAll<HTMLElement>('[role="radio"]')
      .item(Math.max(next, 1) - 1)
      ?.focus();
  };

  return (
    <RadioGroup
      aria-label={value === null ? "Rating, multiple values" : "Rating"}
      data-size={size}
      data-mixed={value === null || undefined}
      disabled={disabled}
      className={cn(styles.root, className)}
      value={current > 0 ? current : null}
      onValueChange={(next: number | null) => onValueChange(next ?? 0)}
      onKeyDown={jump}
      onMouseDown={press}
      {...props}
    >
      {STARS.map((star) => (
        <Radio.Root
          key={star}
          value={star}
          aria-label={`${star} ${star === 1 ? "Star" : "Stars"}`}
          data-filled={star <= current || undefined}
          className={styles.star}
          onClick={() => {
            if (star === value && !disabled) onValueChange(0);
          }}
        >
          <IconStar size={size === "sm" ? 16 : 14} />
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
