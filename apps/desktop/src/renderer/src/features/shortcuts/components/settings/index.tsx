import { IconMagnifier } from "@pond/icons";
import { Button, Empty, EmptyPreview, Input, Settings } from "@pond/ui";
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
          setNativeErrors([
            "Couldn't check global shortcut availability. Reopen Hotkeys to retry.",
          ]);
        });
    } catch (error_) {
      setNotice({
        kind: "error",
        id,
        message: errorCopy(
          error_,
          "Couldn't change this shortcut. Your previous shortcut is unchanged.",
        ),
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
        `${bindings[id].group} ${bindings[id].label}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  const groups = new Map<string, Array<ShortcutId>>();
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
              placeholder="Record Shortcut"
              disabled={!loaded || pending || disabled}
              aria-label={`Change ${bindings[id].label} Shortcut`}
              value={
                recording === id
                  ? "Press keys"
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
                    message: "Choose a supported key combination.",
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
                          message: `Already used by ${other}. Swap to give ${other} ${chordGlyphs(previous).join(" ")}.`,
                          exchange,
                        }
                      : {
                          kind: "error",
                          id,
                          message: `Already used by ${other}. Choose another shortcut.`,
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
              aria-label={`${defaults[id].keys ? "Reset" : "Clear"} ${bindings[id].label} Shortcut`}
              disabled={pending || disabled}
              onClick={() => {
                const overrides = { ...current.overrides };
                delete overrides[id];
                void patch(id, { overrides });
              }}
            >
              {defaults[id].keys ? "Reset" : "Clear"}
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
                Swap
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
            aria-label="Search Shortcuts"
            placeholder="Search…"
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
                  {group} ({ids.length})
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
          <Empty.Title>{`No Shortcuts for “${search.trim()}”`}</Empty.Title>
        </Empty.Root>
      )}
    </div>
  );
}
