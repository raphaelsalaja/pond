import type { ComponentPropsWithRef, ReactNode } from "react";
import styles from "./styles.module.css";

export interface CtaProps {
  href: string;
  children: ReactNode;
  variant?: "solid" | "outline" | "tertiary";
  size?: "md" | "sm";
  /** Stretches to its container, for the buttons at the foot of a card. */
  block?: boolean;
  /** A single key that presses the button from anywhere on the page, shown in a chip after its label. */
  shortcut?: string;
}

export function Cta({
  href,
  children,
  variant = "solid",
  size = "md",
  block = false,
  shortcut,
}: CtaProps) {
  return (
    <a
      className={styles.root}
      data-variant={variant}
      data-size={size}
      data-block={block || undefined}
      data-shortcut={shortcut}
      aria-keyshortcuts={shortcut}
      href={href}
    >
      {children}
      {shortcut && (
        <kbd className={styles.key} aria-hidden>
          {shortcut}
        </kbd>
      )}
    </a>
  );
}

type CtaButtonProps = Omit<CtaProps, "href" | "block" | "children"> &
  ComponentPropsWithRef<"button">;

/** The same button for an action on the page, such as opening a dialog, rather than a link. */
export function CtaButton({
  children,
  variant = "solid",
  size = "md",
  shortcut,
  ...props
}: CtaButtonProps) {
  return (
    <button
      type="button"
      className={styles.root}
      data-variant={variant}
      data-size={size}
      data-shortcut={shortcut}
      aria-keyshortcuts={shortcut}
      {...props}
    >
      {children}
      {shortcut && (
        <kbd className={styles.key} aria-hidden>
          {shortcut}
        </kbd>
      )}
    </button>
  );
}
