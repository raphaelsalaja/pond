import { Button, Checkbox, Dialog, Empty, Field, Input } from "@pond/ui";
import { MIN_LOCK_PASSWORD_LENGTH } from "@shared/locked-note";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import {
  refreshNoteLockStatus,
  refreshNoteLockTouchId,
  useNoteLockStatus,
  useNoteLockTouchId,
} from "@/features/saves/state/note-lock";
import type { Save } from "@/features/saves/types";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import styles from "./styles.module.css";

/** Opens this Library's locked Notes. Null on success, or what went wrong. */
async function unlock(password: string): Promise<string | null> {
  try {
    const result = await window.pond.query("saves.unlockNotes", { password });
    if (!result.ok) return result.error;
    await refreshNoteLockStatus();
    return null;
  } catch (error) {
    return errorCopy(error, "Couldn't unlock locked Notes. Try again.");
  }
}

/** Opens this Library's locked Notes with Touch ID. Null on success or a closed sheet, or what went wrong. */
async function unlockWithTouchId(): Promise<string | null> {
  try {
    const result = await window.pond.query("saves.unlockNotesWithTouchId", {});
    if (result.ok) {
      await refreshNoteLockStatus();
      return null;
    }
    await refreshNoteLockTouchId();
    return result.cancelled ? null : result.error;
  } catch (error) {
    return errorCopy(
      error,
      "Couldn't unlock with Touch ID. Enter the Lock Password.",
    );
  }
}

/** Turns Touch ID on or off for this Library on this Mac, and says how it went. */
export async function setTouchId(enabled: boolean): Promise<boolean> {
  try {
    const result = await window.pond.query("saves.setNoteLockTouchId", {
      enabled,
    });
    await refreshNoteLockTouchId();
    if (result.ok) {
      notify({
        id: "note-lock-touch-id",
        title: enabled ? "Turned On Touch ID" : "Turned Off Touch ID",
        status: "success",
      });
      return true;
    }
    if (!result.cancelled) {
      notify({
        id: "note-lock-touch-id",
        title: result.error,
        status: "error",
      });
    }
    return false;
  } catch (error) {
    notify({
      id: "note-lock-touch-id",
      title: errorCopy(error, "Couldn't change Touch ID. Try again."),
      status: "error",
    });
    return false;
  }
}

/** Locks a Note whose Library's locked Notes are already open, and says how it went. */
export async function lockOpenNote(save: Save): Promise<boolean> {
  try {
    const result = await window.pond.query("saves.lockNote", { id: save.id });
    if (!result.ok) {
      notify({ id: "note-lock", title: result.error, status: "error" });
      return false;
    }
    notify({ id: "note-lock", title: "Locked Note", status: "success" });
    return true;
  } catch (error) {
    notify({
      id: "note-lock",
      title: errorCopy(error, "Couldn't lock this Note."),
      status: "error",
    });
    return false;
  }
}

/** Takes a Note's lock off, back to a plain Markdown file. */
export async function removeLock(save: Save): Promise<void> {
  try {
    const result = await window.pond.query("saves.removeNoteLock", {
      id: save.id,
    });
    notify(
      result.ok
        ? { id: "note-lock", title: "Removed Lock", status: "success" }
        : { id: "note-lock", title: result.error, status: "error" },
    );
  } catch (error) {
    notify({
      id: "note-lock",
      title: errorCopy(error, "Couldn't remove this Note's lock."),
      status: "error",
    });
  }
}

/** Closes every locked Note in the Library until the Lock Password is entered again. */
export async function lockNotesNow(): Promise<void> {
  await window.pond.query("saves.lockNotesNow", {});
  await refreshNoteLockStatus();
}

/**
 * A locked Note while its Library's locked Notes are closed: the title stays,
 * the text waits for the Lock Password.
 */
export function LockedNote({
  save,
  autoFocus = true,
}: {
  save: Save;
  autoFocus?: boolean;
}) {
  const touchId = useNoteLockTouchId();
  const touchIdChoice = useId();
  const [password, setPassword] = useState("");
  const [enrol, setEnrol] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter the Lock Password.");
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await unlock(password);
    if (!failure && enrol) await setTouchId(true);
    setBusy(false);
    if (failure) setError(failure);
    else setPassword("");
  };

  const touch = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const failure = await unlockWithTouchId();
    setBusy(false);
    if (failure) setError(failure);
  };

  return (
    <Empty.Root className={styles.empty} data-locked-note={save.id}>
      <Empty.Title>This Note Is Locked</Empty.Title>
      <Empty.Description>
        {touchId === "on"
          ? "Use Touch ID or enter the Lock Password to read and edit it."
          : "Enter the Lock Password to read and edit it."}
      </Empty.Description>
      <form
        className={styles.form}
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <Field.Root invalid={error !== null || undefined}>
          <Field.Label>Lock Password</Field.Label>
          <Input.Root>
            <Field.Control
              render={<Input.Field />}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              autoComplete="current-password"
              disabled={busy}
              autoFocus={autoFocus}
            />
          </Input.Root>
          {error ? <Field.Error match>{error}</Field.Error> : null}
        </Field.Root>
        {touchId === "off" ? (
          <label className={styles.choice} htmlFor={touchIdChoice}>
            <Checkbox.Root
              id={touchIdChoice}
              checked={enrol}
              disabled={busy}
              onCheckedChange={(checked) => setEnrol(checked === true)}
            >
              <Checkbox.Indicator />
            </Checkbox.Root>
            Unlock With Touch ID Next Time
          </label>
        ) : null}
        <Empty.Action>
          {touchId === "on" ? (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void touch()}
            >
              Use Touch ID
            </Button>
          ) : null}
          <Button type="submit" loading={busy} disabled={busy}>
            Unlock
          </Button>
        </Empty.Action>
      </form>
    </Empty.Root>
  );
}

/**
 * Locks a Note when the Library's locked Notes are closed: the first time,
 * it sets the Library's Lock Password; after that, it asks for it.
 */
export function LockNoteDialog({
  save,
  onClose,
}: {
  save: Save;
  onClose: () => void;
}) {
  const status = useNoteLockStatus();
  const creating = status?.hasPassword === false;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = (): string | null => {
    if (!password) return "Enter a Lock Password.";
    if (!creating) return null;
    if (password.length < MIN_LOCK_PASSWORD_LENGTH) {
      return `Use at least ${MIN_LOCK_PASSWORD_LENGTH} characters.`;
    }
    if (confirm !== password) return "The passwords don't match.";
    return null;
  };

  const submit = async () => {
    if (busy) return;
    const invalid = problem();
    setError(invalid);
    if (invalid) return;
    setBusy(true);
    try {
      if (creating) {
        const result = await window.pond.query("saves.createLockPassword", {
          password,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        await refreshNoteLockStatus();
      } else {
        const failure = await unlock(password);
        if (failure) {
          setError(failure);
          return;
        }
      }
      if (await lockOpenNote(save)) onClose();
    } catch (error_) {
      setError(errorCopy(error_, "Couldn't lock this Note. Try again."));
    } finally {
      setBusy(false);
    }
  };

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
          <form
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
            noValidate
          >
            <Dialog.Header>
              <Dialog.Title>
                {creating ? "Create a Lock Password" : "Lock Note"}
              </Dialog.Title>
            </Dialog.Header>
            <Dialog.Content className={styles.content}>
              <Dialog.Description>
                {creating
                  ? "Locked Notes are encrypted with this password, on this computer and in every copy of the Library. If you forget it, Pond can't recover them."
                  : "Enter this Library's Lock Password to lock the Note."}
              </Dialog.Description>
              <Field.Root invalid={error !== null || undefined}>
                <Field.Label>Lock Password</Field.Label>
                <Input.Root size="md">
                  <Field.Control
                    render={<Input.Field />}
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.currentTarget.value)}
                    autoComplete={
                      creating ? "new-password" : "current-password"
                    }
                    disabled={busy}
                    autoFocus
                  />
                </Input.Root>
                {error && !creating ? (
                  <Field.Error match>{error}</Field.Error>
                ) : null}
              </Field.Root>
              {creating ? (
                <Field.Root invalid={error !== null || undefined}>
                  <Field.Label>Confirm Password</Field.Label>
                  <Input.Root size="md">
                    <Field.Control
                      render={<Input.Field />}
                      type="password"
                      value={confirm}
                      onChange={(event) =>
                        setConfirm(event.currentTarget.value)
                      }
                      autoComplete="new-password"
                      disabled={busy}
                    />
                  </Input.Root>
                  {error ? <Field.Error match>{error}</Field.Error> : null}
                </Field.Root>
              ) : null}
              <p className={styles.note}>
                The title, tags, folder and dates stay visible. Copies made
                before locking, like backups, stay readable.
              </p>
            </Dialog.Content>
            <Dialog.Footer>
              <Dialog.Cancel disabled={busy} />
              <Dialog.Confirm type="submit" loading={busy}>
                Lock Note
              </Dialog.Confirm>
            </Dialog.Footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
