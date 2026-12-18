import {
  IconArrowRotateClockwise,
  IconDownload,
  IconFile,
  IconMagnifier,
  IconMediaPause,
  IconMediaPlay,
  IconPlus,
  IconRingBox,
  IconXmark,
} from "@pond/icons";
import { Button } from "@pond/ui";
import log from "electron-log/renderer";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import defaultAppIcon from "@/generated/app-icon-previews/aqua.png";
import { errorCopy } from "@/shared/lib/error-copy";
import type { PondTrayPanelApi } from "../../../../preload/tray-panel";
import type {
  TrayPanelAction,
  TrayPanelArrow,
  TrayPanelAttentionItem,
  TrayPanelRecentSave,
  TrayPanelSnapshot,
} from "../../../../shared/tray-panel-contracts";
import { paintShell } from "../boot-shell";
import { activityDetail, trayPanelStatusLabel } from "./model";
import { trayPanelSilhouettePath } from "./silhouette";
import styles from "./styles.module.css";

declare global {
  interface Window {
    pondTrayPanel?: PondTrayPanelApi;
  }
}

const REFRESH_MS = 2000;
const ACTION_FAILED = "Pond couldn't finish that action. Try again.";

function dismiss() {
  void window.pondTrayPanel?.dismiss();
}

function RecentTile({
  save,
  onOpen,
}: {
  save: TrayPanelRecentSave;
  onOpen: () => void;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <Button
      variant="bare"
      width="full"
      className={styles["recent-tile"]}
      title={save.title}
      aria-label={`Open ${save.title}`}
      onClick={onOpen}
    >
      {save.thumbnailUrl && !broken ? (
        <img
          src={save.thumbnailUrl}
          alt=""
          draggable={false}
          onError={() => setBroken(true)}
        />
      ) : (
        <span className={styles["recent-fallback"]} aria-hidden>
          <IconFile size={18} />
        </span>
      )}
      <span className={styles["recent-title"]}>{save.title}</span>
    </Button>
  );
}

function attentionAction(item: TrayPanelAttentionItem): TrayPanelAction {
  return item.target === "sources"
    ? { kind: "open-sources" }
    : { kind: "open-downloads" };
}

export function TrayPanel() {
  const [snapshot, setSnapshot] = useState<TrayPanelSnapshot | null>(null);
  const [arrow, setArrow] = useState<TrayPanelArrow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const shadowPathRef = useRef<SVGPathElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const outlineRef = useRef<SVGSVGElement>(null);
  const outlinePathRef = useRef<SVGPathElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    void window.pondTrayPanel
      ?.ready()
      .then((next) => {
        if (!live || !next) return;
        paintShell(next.snapshot.shell);
        setSnapshot(next.snapshot);
        setArrow(next.arrow);
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        log.error("[pond tray-panel] snapshot failed", cause);
        dismiss();
      });
    return () => {
      live = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (!arrow) return;
    const shell = shellRef.current;
    const shadow = shadowRef.current;
    const shadowPath = shadowPathRef.current;
    const surface = surfaceRef.current;
    const outline = outlineRef.current;
    const outlinePath = outlinePathRef.current;
    const panel = panelRef.current;
    if (
      !shell ||
      !shadow ||
      !shadowPath ||
      !surface ||
      !outline ||
      !outlinePath ||
      !panel
    ) {
      return;
    }
    const draw = () => {
      const shellRect = shell.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const silhouette = trayPanelSilhouettePath({
        panel: {
          x: panelRect.left - shellRect.left,
          y: panelRect.top - shellRect.top,
          width: panelRect.width,
          height: panelRect.height,
        },
        tipX: arrow.windowX,
        edge: arrow.edge,
        arrowHeight:
          arrow.edge === "top"
            ? panelRect.top - shellRect.top
            : shellRect.bottom - panelRect.bottom,
      });
      surface.style.clipPath = `path("${silhouette}")`;
      shadow.style.clipPath = `path(evenodd, "M-80 -80H${shellRect.width + 80}V${shellRect.height + 80}H-80Z ${silhouette}")`;
      shadowPath.setAttribute("d", silhouette);
      outline.style.clipPath = `path("${silhouette}")`;
      outline.setAttribute(
        "viewBox",
        `0 0 ${shellRect.width} ${shellRect.height}`,
      );
      outlinePath.setAttribute("d", silhouette);
    };
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(shell);
    resize.observe(panel);
    return () => resize.disconnect();
  }, [arrow]);

  useEffect(() => {
    if (!snapshot) return;
    const frame = requestAnimationFrame(() => {
      rootRef.current?.focus();
      const shell = shellRef.current;
      const height = shell
        ? Math.ceil(shell.getBoundingClientRect().height)
        : undefined;
      void window.pondTrayPanel?.present(height);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [snapshot]);

  useEffect(() => {
    if (!loaded) return;
    const timer = window.setInterval(() => {
      void window.pondTrayPanel
        ?.refresh()
        .then((next) => {
          if (!next) return;
          paintShell(next.shell);
          setSnapshot(next);
        })
        .catch((cause: unknown) => {
          log.error("[pond tray-panel] refresh failed", cause);
        });
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loaded]);

  async function perform(action: TrayPanelAction) {
    if (busy) return;
    setBusy(action.kind);
    setError(null);
    try {
      const next = await window.pondTrayPanel?.action(action);
      if (next) {
        paintShell(next.shell);
        setSnapshot(next);
      }
    } catch (cause) {
      log.error("[pond tray-panel] action failed", cause);
      setError(errorCopy(cause, ACTION_FAILED));
    } finally {
      setBusy(null);
    }
  }

  if (!snapshot) {
    return <div ref={rootRef} className={styles.root} />;
  }

  const status = trayPanelStatusLabel(snapshot);
  const paused = snapshot.paused;
  const hasActivity = snapshot.activity.length > 0;

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the window listens for Escape anywhere inside it
    <div
      ref={rootRef}
      className={styles.root}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <div
        ref={shellRef}
        className={styles.shell}
        data-edge={arrow?.edge}
        data-arrow-x={arrow?.windowX}
      >
        <div className={styles.material} aria-hidden>
          <div ref={shadowRef} className={styles.shadow}>
            <svg className={styles["shadow-silhouette"]}>
              <path ref={shadowPathRef} />
            </svg>
          </div>
          <div ref={surfaceRef} className={styles.surface} />
        </div>
        <svg ref={outlineRef} className={styles.outline} aria-hidden>
          <path ref={outlinePathRef} />
        </svg>
        <section ref={panelRef} className={styles.panel} aria-label="Pond menu">
          <header className={styles.header}>
            <img className={styles.mark} src={defaultAppIcon} alt="" />
            <div className={styles.identity}>
              <strong>{snapshot.libraryName}</strong>
              <span>{snapshot.active.toLocaleString()} saves</span>
            </div>
            <div className={styles["status-group"]}>
              <span className={styles.status} data-paused={paused || undefined}>
                <span className={styles["status-dot"]} aria-hidden />
                {status}
              </span>
              <Button
                variant="ghost"
                icon
                size="xs"
                aria-label={paused ? "Resume saving" : "Pause saving"}
                title={paused ? "Resume saving" : "Pause saving"}
                disabled={busy !== null}
                onClick={() =>
                  void perform({ kind: "set-paused", paused: !paused })
                }
              >
                {paused ? <IconMediaPlay /> : <IconMediaPause />}
              </Button>
              <Button
                variant="ghost"
                icon
                size="xs"
                aria-label="Close Pond menu"
                title="Close"
                onClick={dismiss}
              >
                <IconXmark />
              </Button>
            </div>
          </header>

          <div
            className={styles["quick-grid"]}
            role="group"
            aria-label="Quick actions"
          >
            <Button
              variant="bare"
              width="full"
              className={styles["quick-action"]}
              disabled={busy !== null}
              onClick={() => void perform({ kind: "quick-capture" })}
            >
              <IconPlus />
              <span>Capture</span>
            </Button>
            <Button
              variant="bare"
              width="full"
              className={styles["quick-action"]}
              disabled={busy !== null}
              onClick={() => void perform({ kind: "add-files" })}
            >
              <IconDownload />
              <span>Add Files</span>
            </Button>
            <Button
              variant="bare"
              width="full"
              className={styles["quick-action"]}
              disabled={busy !== null}
              onClick={() => void perform({ kind: "search-library" })}
            >
              <IconMagnifier />
              <span>Search</span>
            </Button>
            <Button
              variant="bare"
              width="full"
              className={styles["quick-action"]}
              disabled={busy !== null}
              onClick={() => void perform({ kind: "file-ring" })}
            >
              <IconRingBox />
              <span>File To</span>
            </Button>
          </div>

          <div className={styles.content}>
            {error ? <p className={styles.error}>{error}</p> : null}

            {snapshot.attention.length > 0 ? (
              <section className={styles.section} aria-label="Needs attention">
                <div className={styles["section-header"]}>
                  <h2>Needs attention</h2>
                  {snapshot.failed > 0 ? (
                    <Button
                      variant="text"
                      size="xs"
                      className={styles["text-button"]}
                      disabled={busy !== null}
                      onClick={() => void perform({ kind: "retry-failed" })}
                    >
                      <IconArrowRotateClockwise size={12} />
                      Retry
                    </Button>
                  ) : null}
                </div>
                <div className={styles["card-list"]}>
                  {snapshot.attention.map((item) => (
                    <Button
                      key={item.id}
                      variant="bare"
                      width="full"
                      className={styles["attention-row"]}
                      data-tone={item.tone}
                      onClick={() => void perform(attentionAction(item))}
                    >
                      <span className={styles["attention-dot"]} aria-hidden />
                      <span className={styles["row-text"]}>
                        <strong>{item.title}</strong>
                        <span>{item.detail}</span>
                      </span>
                    </Button>
                  ))}
                </div>
              </section>
            ) : null}

            <section className={styles.section} aria-label="Activity">
              <div className={styles["section-header"]}>
                <h2>Activity</h2>
                {hasActivity ? (
                  <Button
                    variant="text"
                    size="xs"
                    className={styles["text-button"]}
                    onClick={() => void perform({ kind: "open-downloads" })}
                  >
                    View all
                  </Button>
                ) : null}
              </div>
              {hasActivity ? (
                <div className={styles["card-list"]}>
                  {snapshot.activity.map((item) => (
                    <Button
                      key={item.id}
                      variant="bare"
                      width="full"
                      className={styles["activity-row"]}
                      onClick={() =>
                        void perform({ kind: "open-save", saveId: item.id })
                      }
                    >
                      <span className={styles["row-text"]}>
                        <strong>{item.title}</strong>
                        <span>{activityDetail(item)}</span>
                      </span>
                      {item.progress > 0 ? (
                        <span className={styles.progress} aria-hidden>
                          <span
                            style={{
                              width: `${Math.round(item.progress * 100)}%`,
                            }}
                          />
                        </span>
                      ) : null}
                    </Button>
                  ))}
                </div>
              ) : (
                <div className={styles["empty-card"]}>
                  <strong>Nothing is saving right now</strong>
                  <span>New captures and imports will show up here.</span>
                </div>
              )}
            </section>

            <section className={styles.section} aria-label="Recent saves">
              <div className={styles["section-header"]}>
                <h2>Recent</h2>
              </div>
              {snapshot.recents.length > 0 ? (
                <div className={styles["recent-grid"]}>
                  {snapshot.recents.map((save) => (
                    <RecentTile
                      key={save.id}
                      save={save}
                      onOpen={() =>
                        void perform({ kind: "open-save", saveId: save.id })
                      }
                    />
                  ))}
                </div>
              ) : (
                <div className={styles["empty-card"]}>
                  <strong>No completed saves yet</strong>
                  <span>Capture something and it will appear here.</span>
                </div>
              )}
            </section>
          </div>

          <footer className={styles.footer}>
            <Button
              variant="text"
              size="xs"
              className={styles["footer-button"]}
              onClick={() => void perform({ kind: "open-library" })}
            >
              Open Pond
            </Button>
            <span className={styles.version}>v{snapshot.version}</span>
            <div className={styles["footer-right"]}>
              <Button
                variant="text"
                size="xs"
                className={styles["footer-button"]}
                onClick={() => void perform({ kind: "open-settings" })}
              >
                Settings
              </Button>
              <Button
                variant="text"
                size="xs"
                className={styles["footer-button"]}
                data-danger
                onClick={() => void perform({ kind: "quit" })}
              >
                Quit
              </Button>
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}
