import type { Query } from "@pond/schema/filters/types";
import { Button, Dialog, Field, Input } from "@pond/ui";
import {
  REMOTE_FOLDER_NAME_MAX,
  REMOTE_RULES_MAX,
} from "@shared/remote-library-contracts";
import { useLayoutEffect, useRef, useState } from "react";
import {
  compileRuleQuery,
  editableQuery,
  RuleEditor,
  ruleQueryReady,
} from "@/shared/components/conditions-editor";
import type { RuleChoices } from "@/shared/components/conditions-editor";
import styles from "./styles.module.css";

interface RulesDialogProps {
  /** The Smart Folder whose rules are edited; absent for a new one, which is also named here. */
  editing?: { name: string; grouped: boolean };
  query: Query;
  /** The server's folders and tags, offered as values for those rules. */
  choices: RuleChoices;
  /** Resolves with the server's reason when it refuses, so the dialog stays open and shows it. */
  onSave: (name: string, query: Query) => Promise<string | null>;
  onClose: () => void;
}

/** Names a new Smart Folder and edits its rules, or edits the rules of one the server has. */
export function RulesDialog({
  editing,
  choices,
  onSave,
  onClose,
  ...initial
}: RulesDialogProps) {
  const [name, setName] = useState("");
  const [query, setQuery] = useState(() => editableQuery(initial.query));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- The dialog mounts closed and opens before paint so its enter transition runs.
    setOpen(true);
  }, []);

  const submit = async () => {
    if (pending.current) return;
    const named = name.trim();
    if (!editing && !named) return setError("Name the Smart Folder.");
    /** Said here, so a long name or long rules are refused in the dialog and never cut. */
    if (named.length > REMOTE_FOLDER_NAME_MAX) {
      return setError(
        `A name holds up to ${REMOTE_FOLDER_NAME_MAX} characters.`,
      );
    }
    if (!ruleQueryReady(query)) return setError("Complete every rule to save.");
    const rules = compileRuleQuery(query);
    if (JSON.stringify(rules).length > REMOTE_RULES_MAX) {
      return setError("These rules are too long to send. Remove some.");
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    return onSave(named, rules)
      .then(
        (refusal) => {
          if (refusal) setError(refusal);
          else setOpen(false);
        },
        () => setError("Pond couldn't save these rules. Try again."),
      )
      .finally(() => {
        pending.current = false;
        setBusy(false);
      });
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (pending.current) details.cancel();
        else setOpen(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup className={styles.popup}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
            aria-busy={busy}
          >
            <Dialog.Header>
              <Dialog.Title>
                {editing
                  ? `Edit Rules for "${editing.name}"`
                  : "New Smart Folder"}
              </Dialog.Title>
            </Dialog.Header>
            <div className={styles.body}>
              {editing ? null : (
                <Field.Root className={styles.name}>
                  <Field.Label>Smart Folder Name</Field.Label>
                  <Input.Root size="sm">
                    <Field.Control
                      render={<Input.Field autoFocus />}
                      value={name}
                      onValueChange={setName}
                      disabled={busy}
                    />
                  </Input.Root>
                </Field.Root>
              )}
              <Dialog.Description className={styles.description}>
                A Smart Folder collects the Saves that match these rules.
              </Dialog.Description>
              {editing?.grouped ? (
                <p className={styles.inherited}>
                  It also matches the rules of its group.
                </p>
              ) : null}
              <fieldset className={styles.editor} disabled={busy}>
                <legend className={styles.hidden}>Matching Rules</legend>
                <RuleEditor
                  query={query}
                  choices={choices}
                  onChange={setQuery}
                />
              </fieldset>
              {error ? (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              ) : null}
            </div>
            <Dialog.Footer>
              <Dialog.Cancel disabled={busy} />
              <Button
                type="submit"
                variant="primary"
                disabled={busy}
                loading={busy}
              >
                {editing ? "Save" : "Create"}
              </Button>
            </Dialog.Footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
