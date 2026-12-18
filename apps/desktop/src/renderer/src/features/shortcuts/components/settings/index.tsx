import { IconMagnifier } from "@pond/icons";
import { Button, Empty, EmptyPreview, Input, Settings } from "@pond/ui";
import { messages } from "@shared/i18n";
import { shortcutGroupTitle } from "@shared/shortcuts";
import type { ShortcutGroup } from "@shared/shortcuts";
import log from "electron-log/renderer";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { errorCopy } from "@/shared/lib/error-copy";
import {
  chordGlyphs,
  isRecordable,
  isShortcutId,
  isValidShortcut,
  resolveShortcuts,
  shortcutConflict,
} from "@/shared/lib/shortcuts";
import type { ShortcutId } from "@/shared/lib/shortcuts";
import { savePrefsSection, usePrefs } from "@/shared/state/prefs";
import styles from "./styles.module.css";

const t = messages("shortcuts");

/** What the row being recorded says after a refused or failed change. */
type Notice =
  | { kind: "error"; id: ShortcutId; message: string }
  | {
      kind: "swap";
      id: ShortcutId;
      message: string;
      /** Only the two exchanged bindings, merged into the overrides current at click time. */
      exchange: Record<string, string>;
    };

export function ShortcutSettings({
  only,
  disabled = false,
  renderList,
}: {
  only?: ReadonlyArray<ShortcutId>;
  disabled?: boolean;
  renderList?: (rows: ReactNode) => ReactNode;
} = {}) {
  const [preferences, , loaded] = usePrefs("shortcuts");
  const [search, setSearch] = useState("");
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [nativeErrors, setNativeErrors] = useState<Array<string>>([]);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void window.pond
      .query("settings.globalShortcutStatus", {})
      .then((status) => {
        if (active) setNativeErrors(status.errors);
      })
      .catch((cause: unknown) => {
        log.warn("[pond shortcuts] global shortcut status failed", cause);
      });
    return () => {
      active = false;
    };
  }, []);

  const patch = async (id: ShortcutId, delta: Partial<typeof preferences>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setNotice(null);
    try {
      await savePrefsSection("shortcuts", delta);
      setRecording(null);
      await window.pond
        .query("settings.globalShortcutStatus", {})
        .then((status) => setNativeErrors(status.errors))
        .catch(() => {
          setNativeErrors([t("settingsStatusFailedMessage")]);
        });
    } catch (error_) {
      setNotice({
        kind: "error",
        id,
        message: errorCopy(error_, t("settingsChangeFailedMessage")),
      });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const current = loaded
    ? preferences
    : { profile: "pond" as const, overrides: {} };
  const bindings = resolveShortcuts(current);
  const defaults = resolveShortcuts({ ...current, overrides: {} });
  const matching = Object.keys(bindings)
    .filter(isShortcutId)
    .filter(
      (id) =>
        (only ? only.includes(id) : isRecordable(bindings[id])) &&
        `${shortcutGroupTitle(bindings[id].group)} ${bindings[id].label}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  const groups = new Map<ShortcutGroup, Array<ShortcutId>>();
  for (const id of matching) {
    const group = bindings[id].group;
    const ids = groups.get(group) ?? [];
    ids.push(id);
    groups.set(group, ids);
  }

  const renderRows = (ids: Array<ShortcutId>) =>
    ids.map((id) => (
      <Settings.Item
        className={styles.row}
        key={id}
        id={`setting-shortcuts-${id}`}
      >
        <Settings.ItemDetails>
          <Settings.ItemTitle>{bindings[id].label}</Settings.ItemTitle>
        </Settings.ItemDetails>
        <Settings.ItemControl className={styles.controls}>
          <Input.Root className={styles.recorder} variant="secondary">
            <Input.Field
              readOnly
              placeholder={t("settingsRecordPlaceholder")}
              disabled={!loaded || pending || disabled}
              aria-label={t("settingsChangeLabel", {
                shortcut: bindings[id].label,
              })}
              value={
                recording === id
                  ? t("settingsRecordingValue")
                  : chordGlyphs(bindings[id].keys ?? "").join(" ")
              }
              onFocus={() => {
                setRecording(id);
                setNotice(null);
              }}
              onClick={() => {
                setRecording(id);
                setNotice(null);
              }}
              onBlur={() => {
                setRecording((active) => (active === id ? null : active));
              }}
              onKeyDown={(event) => {
                if (recording !== id || pendingRef.current) return;
                /** Tab and Shift-Tab leave the field, so keyboard users can move past it. */
                if (
                  event.key === "Tab" &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.altKey
                ) {
                  setRecording(null);
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                if (event.key === "Escape") {
                  setRecording(null);
                  return;
                }
                if (["Meta", "Control", "Alt", "Shift"].includes(event.key)) {
                  return;
                }
                const key = event.code.startsWith("Digit")
                  ? event.code.slice(5)
                  : event.code.startsWith("Key")
                    ? event.code.slice(3)
                    : event.code === "Space"
                      ? "Space"
                      : event.key;
                const keys = [
                  event.metaKey ? "Meta" : null,
                  event.ctrlKey ? "Control" : null,
                  event.altKey ? "Alt" : null,
                  event.shiftKey ? "Shift" : null,
                  key,
                ]
                  .filter(Boolean)
                  .join("+");
                if (!isValidShortcut(keys)) {
                  setNotice({
                    kind: "error",
                    id,
                    message: t("settingsUnsupportedMessage"),
                  });
                  return;
                }
                const conflict = shortcutConflict(id, keys, current);
                if (conflict) {
                  const other = bindings[conflict].label;
                  const previous = bindings[id].keys;
                  const exchange = previous
                    ? { [id]: keys, [conflict]: previous }
                    : {};
                  const swapped = {
                    ...current,
                    overrides: { ...current.overrides, ...exchange },
                  };
                  /** A chord several commands share by design would leave a third owner colliding after the exchange. */
                  setNotice(
                    previous &&
                      !shortcutConflict(id, keys, swapped) &&
                      !shortcutConflict(conflict, previous, swapped)
                      ? {
                          kind: "swap",
                          id,
                          message: t("settingsSwapMessage", {
                            shortcut: other,
                            keys: chordGlyphs(previous).join(" "),
                          }),
                          exchange,
                        }
                      : {
                          kind: "error",
                          id,
                          message: t("settingsConflictMessage", {
                            shortcut: other,
                          }),
                        },
                  );
                  return;
                }
                void patch(id, {
                  overrides: {
                    ...current.overrides,
                    [id]: keys,
                  },
                });
              }}
            />
          </Input.Root>
          {current.overrides[id] ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t(
                defaults[id].keys
                  ? "settingsResetShortcutLabel"
                  : "settingsClearShortcutLabel",
                { shortcut: bindings[id].label },
              )}
              disabled={pending || disabled}
              onClick={() => {
                const overrides = { ...current.overrides };
                delete overrides[id];
                void patch(id, { overrides });
              }}
            >
              {defaults[id].keys
                ? t("settingsResetLabel")
                : t("settingsClearLabel")}
            </Button>
          ) : null}
        </Settings.ItemControl>
        {notice?.id === id ? (
          <div className={styles.notice}>
            <p className={styles.error} role="alert">
              {notice.message}
            </p>
            {notice.kind === "swap" ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending || disabled}
                onClick={() =>
                  void patch(id, {
                    overrides: { ...current.overrides, ...notice.exchange },
                  })
                }
              >
                {t("settingsSwapLabel")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Settings.Item>
    ));

  return (
    <div className={styles.root}>
      {!only && (
        <Input.Root size="md">
          <Input.Icon>
            <IconMagnifier size={12} />
          </Input.Icon>
          <Input.Field
            aria-label={t("settingsSearchLabel")}
            placeholder={t("settingsSearchPlaceholder")}
            value={search}
            onValueChange={setSearch}
          />
        </Input.Root>
      )}
      {nativeErrors.map((message) => (
        <p className={styles.error} role="alert" key={message}>
          {message}
        </p>
      ))}
      {groups.size > 0 ? (
        <div className={styles.groups}>
          {[...groups].map(([group, ids]) => (
            <Settings.Section key={group}>
              {!only && (
                <Settings.SectionTitle>
                  {t("settingsGroupTitle", {
                    group: shortcutGroupTitle(group),
                    count: ids.length,
                  })}
                </Settings.SectionTitle>
              )}
              {renderList ? (
                renderList(renderRows(ids))
              ) : (
                <Settings.List>{renderRows(ids)}</Settings.List>
              )}
            </Settings.Section>
          ))}
        </div>
      ) : (
        <Empty.Root>
          <Empty.Media>
            <EmptyPreview.Root layout="list">
              <EmptyPreview.Row>
                <EmptyPreview.Icon>
                  <IconMagnifier size={12} />
                </EmptyPreview.Icon>
                <EmptyPreview.Line width={36} />
                <EmptyPreview.Space />
                <EmptyPreview.Line width={20} tone="mid" />
              </EmptyPreview.Row>
            </EmptyPreview.Root>
          </Empty.Media>
          <Empty.Title>
            {t("settingsEmptyTitle", { search: search.trim() })}
          </Empty.Title>
        </Empty.Root>
      )}
    </div>
  );
}
