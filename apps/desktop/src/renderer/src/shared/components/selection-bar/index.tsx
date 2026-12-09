import { IconXmark } from "@pond/icons";
import { Button, Keyboard, Menu, Tooltip } from "@pond/ui";
import type { ButtonProps } from "@pond/ui";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { SpecMenu } from "@/shared/components/spec-context-menu";
import { gentleSpring } from "@/shared/lib/motion";
import styles from "./styles.module.css";

interface RootProps {
  label: string;
  count: number;
  onClear: () => void;
  children: ReactNode;
  /**
   * Shared with the control the bar takes the place of, as Explore's search: the bar grows out of that control's shape
   * and shrinks back into it, its count and actions fading in once it is there.
   */
  layoutId?: string;
}

/** Floats over the bottom of the nearest positioned ancestor while rows are selected, the count just above it. */
function Root({ label, count, onClear, children, layoutId }: RootProps) {
  const reduceMotion = useReducedMotion();
  const morph = layoutId !== undefined && !reduceMotion;
  const settle = morph
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { delay: 0.12, duration: 0.16 },
      }
    : {};
  return (
    <Tooltip.Group>
      <div className={styles.dock}>
        <AnimatePresence initial={false}>
          {count > 0 ? (
            <motion.div
              key="selection"
              className={styles.stack}
              initial={morph ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{
                opacity: 0,
                y: morph ? 0 : 8,
                pointerEvents: "none",
                transition: { duration: reduceMotion || morph ? 0 : 0.12 },
              }}
              transition={reduceMotion ? { duration: 0 } : gentleSpring}
            >
              <motion.span
                className={styles.count}
                aria-live="polite"
                {...settle}
              >
                {count.toLocaleString()} Selected
              </motion.span>
              <motion.div
                role="toolbar"
                aria-label={label}
                className={styles.bar}
                layoutId={morph ? layoutId : undefined}
                style={morph ? { borderRadius: 999 } : undefined}
                transition={gentleSpring}
              >
                <motion.div
                  className={styles.actions}
                  data-scroll-fade="horizontal"
                  {...settle}
                >
                  {children}
                </motion.div>
                <Tooltip
                  label="Clear Selection"
                  shortcut={<Keyboard.Cluster keys={["Esc"]} />}
                  side="top"
                >
                  <Button
                    icon
                    size="sm"
                    variant="ghost"
                    aria-label="Clear Selection"
                    onClick={onClear}
                  >
                    <IconXmark size={12} />
                  </Button>
                </Tooltip>
              </motion.div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </Tooltip.Group>
  );
}

function shortcutHint(keys: ReadonlyArray<string> | undefined) {
  return keys?.length ? <Keyboard.Cluster keys={[...keys]} /> : undefined;
}

interface ActionProps extends Omit<
  ButtonProps,
  "icon" | "size" | "variant" | "aria-label"
> {
  label: string;
  shortcut?: ReadonlyArray<string>;
}

/** Stays focusable while disabled so its tooltip still names the icon. */
function Action({ label, shortcut, ...props }: ActionProps) {
  return (
    <Tooltip label={label} shortcut={shortcutHint(shortcut)} side="top">
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={label}
        focusableWhenDisabled
        {...props}
      />
    </Tooltip>
  );
}

interface ActionMenuProps extends Pick<
  ComponentProps<typeof SpecMenu>,
  "buildItems" | "onOpen" | "search" | "searchLabel" | "minWidth"
> {
  label: string;
  shortcut?: ReadonlyArray<string>;
  disabled?: boolean;
  children: ReactElement;
}

function ActionMenu({
  label,
  shortcut,
  disabled,
  children,
  ...menu
}: ActionMenuProps) {
  return (
    <SpecMenu align="center" {...menu}>
      <Tooltip label={label} shortcut={shortcutHint(shortcut)} side="top">
        <Menu.Trigger
          icon
          size="sm"
          variant="ghost"
          aria-label={label}
          disabled={disabled}
        >
          {children}
        </Menu.Trigger>
      </Tooltip>
    </SpecMenu>
  );
}

export const SelectionBar = { Root, Action, Menu: ActionMenu };
