import {
  IconArrowsExpandDiagonal,
  IconChevronLeft,
  IconChevronRight,
  IconFullScreen,
  IconXmark,
} from "@pond/icons";
import { Button, TitleBar, Tooltip } from "@pond/ui";
import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  loadOpenWithApps,
  openWith,
  openWithKind,
  peekOpenWithApps,
  ViewerHud,
} from "@/features/saves";
import type { OpenWithApp, ViewerPosition } from "@/features/saves";
import type { Save } from "@/features/saves/types";
import styles from "./styles.module.css";

/** Set by `Floating`, whose controls sit in pills over the media. */
const FloatingBar = createContext(false);

interface PreviewBarProps {
  title: string;
  position: ViewerPosition | null;
  onClose: () => void;
  onStep: (delta: number) => void;
  onFullScreen?: () => void;
  onExpand?: () => void;
  children?: ReactNode;
}

function Bar({
  title,
  position,
  onClose,
  onStep,
  onFullScreen,
  onExpand,
  children,
}: PreviewBarProps) {
  const paged = position && position.count > 1 ? position : null;
  return (
    <Tooltip.Group>
      <TitleBar.Root className={styles.bar}>
        <TitleBar.Start className={styles.group}>
          <Tool label="Close" onClick={onClose}>
            <IconXmark />
          </Tool>
          {onFullScreen ? (
            <Tool label="Full Screen" onClick={onFullScreen}>
              <IconFullScreen />
            </Tool>
          ) : null}
          {onExpand ? (
            <Tool label="Open Save" onClick={onExpand}>
              <IconArrowsExpandDiagonal />
            </Tool>
          ) : null}
          {paged ? (
            <>
              <Tool
                label="Previous"
                disabled={paged.index === 0}
                onClick={() => onStep(-1)}
              >
                <IconChevronLeft />
              </Tool>
              <Tool
                label="Next"
                disabled={paged.index === paged.count - 1}
                onClick={() => onStep(1)}
              >
                <IconChevronRight />
              </Tool>
            </>
          ) : null}
        </TitleBar.Start>
        <TitleBar.Title className={styles.title}>
          <TitleBar.Label>{title}</TitleBar.Label>
          {paged ? (
            <TitleBar.Meta>
              {paged.index + 1} of {paged.count}
            </TitleBar.Meta>
          ) : null}
        </TitleBar.Title>
        <TitleBar.End className={styles.group}>{children}</TitleBar.End>
      </TitleBar.Root>
    </Tooltip.Group>
  );
}

/** The preview's controls as pills floating over the media, with no title. */
function Floating({
  position,
  onClose,
  onStep,
  onFullScreen,
  onExpand,
  children,
}: Omit<PreviewBarProps, "title">) {
  const paged = position && position.count > 1 ? position : null;
  return (
    <FloatingBar value>
      <ViewerHud.Root>
        <ViewerHud.Bar
          label="Preview"
          start={
            <>
              <Tool label="Close" onClick={onClose}>
                <IconXmark />
              </Tool>
              {onFullScreen ? (
                <Tool label="Full Screen" onClick={onFullScreen}>
                  <IconFullScreen />
                </Tool>
              ) : null}
              {onExpand ? (
                <Tool label="Open Save" onClick={onExpand}>
                  <IconArrowsExpandDiagonal />
                </Tool>
              ) : null}
              {paged ? (
                <>
                  <Tool
                    label="Previous"
                    disabled={paged.index === 0}
                    onClick={() => onStep(-1)}
                  >
                    <IconChevronLeft />
                  </Tool>
                  <Tool
                    label="Next"
                    disabled={paged.index === paged.count - 1}
                    onClick={() => onStep(1)}
                  >
                    <IconChevronRight />
                  </Tool>
                </>
              ) : null}
            </>
          }
          end={children}
        />
      </ViewerHud.Root>
    </FloatingBar>
  );
}

function Tool({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  if (use(FloatingBar)) {
    return (
      <ViewerHud.Tool label={label} disabled={disabled} onClick={onClick}>
        {children}
      </ViewerHud.Tool>
    );
  }
  return (
    <Tooltip label={label} side="bottom">
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

function OpenWith({ save, fileIndex }: { save: Save; fileIndex: number }) {
  const kind = openWithKind(save, fileIndex);
  const [apps, setApps] = useState<Array<OpenWithApp>>(() =>
    peekOpenWithApps(kind),
  );
  const [appsFor, setAppsFor] = useState({ id: save.id, fileIndex, kind });
  if (
    appsFor.id !== save.id ||
    appsFor.fileIndex !== fileIndex ||
    appsFor.kind !== kind
  ) {
    setAppsFor({ id: save.id, fileIndex, kind });
    setApps(peekOpenWithApps(kind));
  }
  useEffect(() => {
    let current = true;
    void loadOpenWithApps({
      ids: [save.id],
      fileIndex,
      kind,
      onApps: (next) => {
        if (current) setApps(next);
      },
    });
    return () => {
      current = false;
    };
  }, [save.id, fileIndex, kind]);
  const floating = use(FloatingBar);
  const app = apps.find((entry) => entry.isDefault) ?? apps[0];
  if (!app) return null;
  return (
    <Button
      size="sm"
      variant={floating ? "ghost" : "secondary"}
      rounding={floating ? "full" : undefined}
      onClick={() => openWith([save.id], fileIndex, app.path)}
    >
      Open with {app.name.replace(/\.app$/i, "")}
    </Button>
  );
}

export const PreviewBar = { Bar, Floating, Tool, OpenWith };
