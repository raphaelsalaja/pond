import { cn, cssVars, Window } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useDeferredValue, useEffect, useState } from "react";
import type { ComponentPropsWithoutRef } from "react";
import {
  DETAILS_WIDTH_DEFAULT,
  DETAILS_WIDTH_MAX,
  detailsMinWidth,
  libraryChrome,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  sidebarMinWidth,
  useDetailsWidth,
  useSidebarWidth,
} from "@/features/library/state/library-chrome";
import {
  paintedShellLayout,
  useShellLayout,
} from "@/features/library/state/shell-layout";
import type {
  ShellDetails,
  ShellLayout,
} from "@/features/library/state/shell-layout";
import { ShortcutKeys } from "@/shared/components/shortcut-keys";
import { useInterfaceZoom } from "@/shared/state/interface-zoom";
import styles from "./styles.module.css";

const t = messages("library");

/** A route that swaps or removes a column snaps it, so the new page mounts at its final width instead of reflowing through the push. */
function useInstantOnChange(
  details: ShellDetails | null,
  railOnly: boolean,
  sidebarHidden: boolean,
) {
  const layout = `${details}:${railOnly}:${sidebarHidden}`;
  const [previous, setPrevious] = useState(layout);
  const [instant, setInstant] = useState(false);
  if (previous !== layout) {
    setPrevious(layout);
    setInstant(true);
  }

  useEffect(() => {
    if (!instant) return;
    const id = requestAnimationFrame(() => setInstant(false));
    return () => cancelAnimationFrame(id);
  }, [instant]);

  return instant;
}

type RootProps = ComponentPropsWithoutRef<"div">;

function Root({ className, style, ...props }: RootProps) {
  const layout = useShellLayout();
  /** A column toggle commits with the grid's deferred repack, so the slide starts after that render instead of stalling on it. */
  const deferred: ShellLayout = {
    details: useDeferredValue(layout.details),
    railOnly: useDeferredValue(layout.railOnly),
    sidebarHidden: useDeferredValue(layout.sidebarHidden),
    leftOpen: useDeferredValue(layout.leftOpen),
    rightOpen: useDeferredValue(layout.rightOpen),
  };
  const { details, railOnly, sidebarHidden, leftOpen, rightOpen } =
    paintedShellLayout(layout, deferred);
  const sidebarWidth = useSidebarWidth();
  const detailsWidth = useDetailsWidth();
  const interfaceZoom = useInterfaceZoom();
  const instant = useInstantOnChange(details, railOnly, sidebarHidden);

  return (
    <Window.Root
      className={cn(styles.shell, className)}
      leftOpen={leftOpen}
      rightOpen={rightOpen}
      instant={instant}
      surface="island"
      style={{
        ...cssVars({
          "--window-left-track": `${sidebarWidth}px`,
          "--window-right-track": `${detailsWidth}px`,
          "--window-zoom-compensation": 1 / interfaceZoom,
        }),
        ...style,
      }}
      {...props}
    />
  );
}

type RailProps = ComponentPropsWithoutRef<"div">;

function Rail(props: RailProps) {
  const { sidebarHidden } = useShellLayout();
  if (sidebarHidden) return null;
  return <Window.Rail {...props} />;
}

type ColumnProps = ComponentPropsWithoutRef<"aside">;

function Sidebar(props: ColumnProps) {
  const width = useSidebarWidth();
  const minWidth = sidebarMinWidth(useInterfaceZoom());
  return (
    <Window.Left
      aria-label={t("shellSidebarLabel")}
      minWidth={minWidth}
      maxWidth={SIDEBAR_WIDTH_MAX}
      defaultWidth={SIDEBAR_WIDTH_DEFAULT}
      width={width}
      collapseShortcut={<ShortcutKeys id="view.sidebar" />}
      onResize={(next) => libraryChrome.setSidebarWidth(next)}
      onCollapse={() => libraryChrome.toggleSidebar()}
      {...props}
    />
  );
}

function Details(props: ColumnProps) {
  const width = useDetailsWidth();
  const minWidth = detailsMinWidth(useInterfaceZoom());
  return (
    <Window.Right
      aria-label={t("shellDetailsLabel")}
      minWidth={minWidth}
      maxWidth={DETAILS_WIDTH_MAX}
      defaultWidth={DETAILS_WIDTH_DEFAULT}
      width={width}
      resizeLabel={t("shellResizeDetailsLabel")}
      collapseShortcut={<ShortcutKeys id="view.inspector" />}
      onResize={(next) => libraryChrome.setDetailsWidth(next)}
      onCollapse={() => libraryChrome.setDetailsOpen(false)}
      {...props}
    />
  );
}

type ContentProps = ComponentPropsWithoutRef<"div">;

function Content({ className, ...props }: ContentProps) {
  return <div className={cn(styles.content, className)} {...props} />;
}

export const AppShell = { Root, Rail, Sidebar, Details, Content };
