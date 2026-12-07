import { IconArrowDownToLine } from "@pond/icons";
import { Button } from "@pond/ui";
import { clsx as cn } from "clsx";
import { useReducedMotionConfig } from "motion/react";
import { createContext, forwardRef, useContext } from "react";
import type {
  ComponentProps,
  ComponentPropsWithoutRef,
  ReactNode,
} from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { ScrollToBottom } from "use-stick-to-bottom";
import { ComposerView } from "../composer-view";
import styles from "./styles.module.css";

function Root({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={cn(styles.root, className)} {...props} />;
}

const Viewport = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div">>(
  function Viewport({ className, ...props }, ref) {
    return (
      <div
        ref={ref}
        className={cn(styles.viewport, className)}
        data-scroll-fade="vertical"
        {...props}
      />
    );
  },
);

function ViewportFooter({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return <div className={cn(styles.footer, className)} {...props} />;
}

function Messages({
  children,
  empty,
}: {
  children: ReactNode;
  empty?: ReactNode;
}) {
  if (!children || (Array.isArray(children) && children.length === 0)) {
    return empty ? <div className={styles.empty}>{empty}</div> : null;
  }
  return <>{children}</>;
}

interface ThreadScroll {
  isAtBottom: boolean;
  scrollToBottom: ScrollToBottom;
}

const ThreadScrollContext = createContext<ThreadScroll | null>(null);

/** Follow, release and return to the latest message from anywhere inside a `Thread.Conversation`. */
export function useThreadScroll(): ThreadScroll {
  const value = useContext(ThreadScrollContext);
  if (!value) throw new Error("useThreadScroll requires Thread.Conversation");
  return value;
}

function ScrollToLatest() {
  const reduceMotion = useReducedMotionConfig();
  const { isAtBottom, scrollToBottom } = useThreadScroll();
  if (isAtBottom) return null;
  return (
    <div className={styles["scroll-action"]}>
      <Button
        aria-label="Read Latest Response"
        icon
        rounding="full"
        size="xs"
        variant="secondary"
        onClick={() => scrollToBottom(reduceMotion ? "instant" : "smooth")}
      >
        <IconArrowDownToLine aria-hidden="true" />
      </Button>
    </div>
  );
}

function Conversation({
  empty,
  composer = <ComposerView />,
  children,
  viewportProps,
  ...props
}: ComponentProps<typeof Root> & {
  empty?: ReactNode;
  composer?: ReactNode;
  viewportProps?: Omit<ComponentProps<typeof Viewport>, "ref">;
}) {
  const reduceMotion = useReducedMotionConfig();
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } =
    useStickToBottom({
      initial: "instant",
      resize: reduceMotion ? "instant" : "smooth",
    });
  return (
    <ThreadScrollContext.Provider value={{ isAtBottom, scrollToBottom }}>
      <Root {...props}>
        <Viewport {...viewportProps} ref={scrollRef}>
          <div ref={contentRef} className={styles.content}>
            <Messages empty={empty}>{children}</Messages>
          </div>
          <ViewportFooter>
            <ScrollToLatest />
            {composer}
          </ViewportFooter>
        </Viewport>
      </Root>
    </ThreadScrollContext.Provider>
  );
}

export const Thread = {
  Root,
  Viewport,
  ViewportFooter,
  Messages,
  ScrollToLatest,
  Conversation,
};
