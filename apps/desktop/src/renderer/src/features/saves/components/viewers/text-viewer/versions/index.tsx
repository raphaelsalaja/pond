import { Button, Dialog, Loader } from "@pond/ui";
import log from "electron-log/renderer";
import { useEffect, useMemo, useState } from "react";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { formatAbsolute } from "@/shared/lib/format";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { notify } from "@/shared/lib/toast";
import { compactDiff, diffLines } from "../version-diff";
import styles from "./styles.module.css";

interface NoteVersionEntry {
  name: string;
  createdAt: number;
  sizeBytes: number;
}

interface NoteVersionsDialogProps {
  save: Save;
  /** The Note's whole file text as it is now, which a restore would replace. */
  markdown: string;
  onClose: () => void;
  /** Hands the restored text back to the editor, so it starts over from it. */
  onRestored: (markdown: string, frontmatter: string) => void;
}

/** A Note's prior texts with what restoring each would change, newest first. */
export function NoteVersionsDialog({
  save,
  markdown,
  onClose,
  onRestored,
}: NoteVersionsDialogProps) {
  const [versions, setVersions] = useState<Array<NoteVersionEntry> | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [texts, setTexts] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.pond
      .query("saves.listNoteVersions", { id: save.id })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setVersions(result.versions);
          setSelected((current) => current ?? result.versions[0]?.name ?? null);
        } else {
          setError(result.error);
        }
      })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't list versions", cause);
        if (!cancelled) setError("Couldn't load this Note's versions.");
      });
    return () => {
      cancelled = true;
    };
  }, [save.id]);

  useEffect(() => {
    if (!selected || selected in texts) return;
    let cancelled = false;
    void window.pond
      .query("saves.readNoteVersion", { id: save.id, name: selected })
      .then((result) => {
        if (cancelled) return;
        setTexts((current) => ({
          ...current,
          [selected]: result.ok ? result.source : null,
        }));
      })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't read a version", cause);
        if (!cancelled) {
          setTexts((current) => ({ ...current, [selected]: null }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [save.id, selected, texts]);

  const selectedText = selected ? (texts[selected] ?? undefined) : undefined;
  const lines = useMemo(() => {
    if (selectedText === undefined || selectedText === null) return null;
    /** Lines repeat across a diff, so each key counts how often its text appeared before it. */
    const seen = new Map<string, number>();
    return compactDiff(diffLines(markdown, selectedText)).map((line) => {
      const signature =
        line.kind === "gap" ? `gap:${line.count}` : `${line.kind}:${line.text}`;
      const occurrence = seen.get(signature) ?? 0;
      seen.set(signature, occurrence + 1);
      return { line, key: `${signature}:${occurrence}` };
    });
  }, [markdown, selectedText]);
  const identical = selectedText !== undefined && selectedText === markdown;

  async function restore() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const result = await window.pond.query("saves.restoreNoteVersion", {
        id: save.id,
        name: selected,
      });
      if (!result.ok) {
        notify({ id: "note-restore", title: result.error });
        return;
      }
      const note = await window.pond.query("saves.readNote", { id: save.id });
      if (note.ok) {
        const prev = pool.get(save.id);
        if (prev) {
          pool.upsert({
            ...prev,
            description: note.markdown.trim() || null,
          });
        }
        onRestored(note.markdown, note.frontmatter);
      }
      notify({
        id: "note-restore",
        title: "Version restored",
        description: "The text it replaced was kept as a version.",
      });
      onClose();
    } catch (cause: unknown) {
      log.warn("[pond note] couldn't restore the version", cause);
      notify({
        id: "note-restore",
        title: "Couldn't restore this version",
        description: "Your text is untouched. Try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (busy) details.cancel();
        else if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          <Dialog.Header>
            <Dialog.Title>Version History</Dialog.Title>
          </Dialog.Header>
          <Dialog.Content className={styles.content}>
            {error ? (
              <p className={styles.empty}>{error}</p>
            ) : versions === null ? (
              <div className={styles.loading}>
                <Loader.Root>Loading versions</Loader.Root>
              </div>
            ) : versions.length === 0 ? (
              <p className={styles.empty}>
                No versions yet. Pond keeps the text a Note replaces each time
                your editing settles, so you can always come back to it.
              </p>
            ) : (
              <div className={styles.columns}>
                <ol className={styles.list}>
                  {versions.map((version) => (
                    <li key={version.name}>
                      <Button
                        variant="bare"
                        className={styles.entry}
                        aria-current={
                          version.name === selected ? "true" : undefined
                        }
                        onClick={() => setSelected(version.name)}
                      >
                        <time
                          dateTime={new Date(version.createdAt).toISOString()}
                          title={formatAbsolute(version.createdAt)}
                        >
                          {relativeTimeFromMs(version.createdAt)}
                        </time>
                      </Button>
                    </li>
                  ))}
                </ol>
                <div className={styles.preview} data-scroll-fade="vertical">
                  {selectedText === undefined ? (
                    <div className={styles.loading}>
                      <Loader.Root>Loading</Loader.Root>
                    </div>
                  ) : selectedText === null ? (
                    <p className={styles.empty}>
                      That version couldn’t be read.
                    </p>
                  ) : identical ? (
                    <p className={styles.empty}>
                      This version is what the Note says now.
                    </p>
                  ) : (
                    <pre className={styles.diff}>
                      {(lines ?? []).map(({ line, key }) =>
                        line.kind === "gap" ? (
                          <span key={key} className={styles.gap}>
                            {line.count} {line.count === 1 ? "line" : "lines"}{" "}
                            unchanged
                          </span>
                        ) : (
                          <span
                            key={key}
                            className={
                              line.kind === "added"
                                ? styles.added
                                : line.kind === "removed"
                                  ? styles.removed
                                  : styles.same
                            }
                          >
                            {line.kind === "added"
                              ? "+ "
                              : line.kind === "removed"
                                ? "− "
                                : "  "}
                            {line.text || " "}
                          </span>
                        ),
                      )}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </Dialog.Content>
          <Dialog.Footer>
            <Dialog.Cancel disabled={busy} />
            <Button
              size="xs"
              variant="primary"
              disabled={!selected || identical || busy || !!error}
              loading={busy}
              onClick={() => void restore()}
            >
              Restore This Version
            </Button>
          </Dialog.Footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
