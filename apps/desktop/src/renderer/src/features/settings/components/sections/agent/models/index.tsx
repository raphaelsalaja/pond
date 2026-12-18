import { IconMagnifier } from "@pond/icons";
import { Button, Checkbox, Dialog, Input, Loader, Settings } from "@pond/ui";
import type { AssistantProvider } from "@shared/assistant";
import { messages } from "@shared/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { savePrefsSection } from "@/shared/state/prefs";
import { PREFS_LOAD_FAILED, useAgentPrefs } from "../load-failed";
import { selectedIds, useModelsCatalog } from "./use-models-catalog";
import styles from "./styles.module.css";

const searchText = messages("search");

/** Picks which of one provider's models fish can choose, from the provider's ••• menu. */
export function EditModelsDialog({
  provider,
  providerName,
  onClose,
}: {
  provider: AssistantProvider;
  providerName: string;
  onClose: () => void;
}) {
  const prefs = useAgentPrefs();
  const { agent, loaded } = prefs;
  const client = useQueryClient();
  const catalog = useModelsCatalog(agent);
  const models = catalog.models.filter((model) => model.provider === provider);
  const defaultId = agent.modelIds[provider];
  const saved = selectedIds(models, agent.visibleModelIds?.[provider]);
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const chosen = draft ?? saved;
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needle = search.trim().toLowerCase();
  /** Deprecated models sink to the bottom, since requests to them may fail. */
  const shown = models
    .filter((model) =>
      `${model.name} ${model.id}`.toLowerCase().includes(needle),
    )
    .sort((a, b) => Number(!!a.deprecated) - Number(!!b.deprecated));
  const loading =
    !loaded ||
    catalog.connectionsPending ||
    (catalog.pending && !models.length);
  const loadError = prefs.failed
    ? PREFS_LOAD_FAILED
    : models.length
      ? null
      : (catalog.loadError ??
        catalog.errors.find((message) => message.includes(providerName)) ??
        null);

  function toggle(id: string, checked: boolean) {
    const next = new Set(chosen);
    if (checked) next.add(id);
    else next.delete(id);
    setDraft(next);
  }

  async function save() {
    if (!draft) {
      onClose();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const ids = models
        .filter(
          (model) =>
            model.available !== false &&
            (draft.has(model.id) || model.id === defaultId),
        )
        .map((model) => model.id);
      await savePrefsSection("agent", {
        visibleModelIds: { ...agent.visibleModelIds, [provider]: ids },
      });
      await client.invalidateQueries({ queryKey: ["assistant-models"] });
      onClose();
    } catch {
      setError("Couldn't save models. Try again.");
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
        <Dialog.Popup className={styles.popup}>
          <form
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <Dialog.Header>
              <Dialog.Title>Edit Models</Dialog.Title>
            </Dialog.Header>
            <Dialog.Content className={styles.content}>
              <Dialog.Description>
                {`Choose which ${providerName} models your fish can pick.`}
              </Dialog.Description>
              <Input.Root size="sm">
                <Input.Icon>
                  <IconMagnifier size={12} />
                </Input.Icon>
                <Input.Field
                  aria-label="Search Models"
                  placeholder={searchText("placeholder")}
                  value={search}
                  onValueChange={setSearch}
                />
              </Input.Root>
              {loading ? (
                <Loader.Root className={styles.status}>
                  Loading models
                </Loader.Root>
              ) : loadError ? (
                <div className={styles.status} role="alert">
                  <span>{loadError}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={prefs.failed ? prefs.retry : catalog.retry}
                  >
                    Try Again
                  </Button>
                </div>
              ) : shown.length ? (
                <Settings.List className={styles.list}>
                  {shown.map((model) => {
                    const isDefault = model.id === defaultId;
                    const unavailable = model.available === false;
                    const tag = isDefault
                      ? "Default"
                      : unavailable
                        ? "Unavailable"
                        : model.deprecated
                          ? "Deprecated"
                          : null;
                    return (
                      <label key={model.id} className={styles.row}>
                        <Checkbox.Root
                          size="sm"
                          aria-label={`Show ${model.name} in Model Pickers`}
                          checked={
                            !unavailable && (isDefault || chosen.has(model.id))
                          }
                          disabled={busy || unavailable || isDefault}
                          onCheckedChange={(checked) =>
                            toggle(model.id, checked)
                          }
                        >
                          <Checkbox.Indicator />
                        </Checkbox.Root>
                        <span className={styles.name}>{model.name}</span>
                        {tag ? <span className={styles.tag}>{tag}</span> : null}
                      </label>
                    );
                  })}
                </Settings.List>
              ) : (
                <p className={styles.status}>
                  {models.length
                    ? "No models match. Try another name."
                    : "No models found."}
                </p>
              )}
              {error ? (
                <Dialog.Description role="alert" data-error>
                  {error}
                </Dialog.Description>
              ) : null}
            </Dialog.Content>
            <Dialog.Footer>
              <Dialog.Cancel disabled={busy} />
              <Dialog.Confirm type="submit" loading={busy}>
                Save
              </Dialog.Confirm>
            </Dialog.Footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
