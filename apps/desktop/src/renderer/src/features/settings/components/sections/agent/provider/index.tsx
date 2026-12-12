import {
  IconCircleCheck as Connected,
  IconInputPasswordEdit as Edit,
  IconExternalLink as ExternalLink,
  IconEye as Eye,
  IconEyeSlash as EyeOff,
  IconTrash as Trash,
} from "@pond/icons";
import { Button, Field, Input, Settings, Switch } from "@pond/ui";
import { providerGroup } from "@shared/assistant";
import type { AssistantProvider } from "@shared/assistant";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { useRef, useState } from "react";
import { AnimateHeight } from "@/shared/components/animate-height";
import { IS_MAC } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";
import { ProviderLogo } from "../icons";
import type { AgentPrefs, KeyRow } from "../types";
import styles from "./styles.module.css";

type Catalog = {
  id: AssistantProvider;
  provider: string;
  needsKey: boolean;
  setupUrl?: string;
};

function endpointPatch(
  id: AssistantProvider,
  value: string,
): Partial<AgentPrefs> {
  if (id === "ollama") return { ollamaBaseUrl: value };
  if (id === "lmstudio") return { lmstudioBaseUrl: value };
  if (id === "azure") return { azureResourceName: value };
  return {};
}

function failMessage(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function ProviderConnection({
  catalog,
  row,
  agent,
  onPatchAgent,
  onRefresh,
  onRemoved,
}: {
  catalog: Catalog;
  row: KeyRow | undefined;
  agent: AgentPrefs;
  onPatchAgent: (patch: Partial<AgentPrefs>) => void | Promise<void>;
  onRefresh: () => Promise<void>;
  onRemoved?: () => void;
}) {
  const connected = Boolean(row?.hasKey);
  const subscription = providerGroup(catalog.id) === "subscription";
  const apple = catalog.id === "apple";
  const setupUrl = catalog.setupUrl;
  const endpointLabel =
    catalog.id === "azure" ? "Resource Name" : "API Base URL";
  const endpoint =
    catalog.id === "ollama"
      ? agent.ollamaBaseUrl
      : catalog.id === "lmstudio"
        ? agent.lmstudioBaseUrl
        : catalog.id === "azure"
          ? agent.azureResourceName
          : undefined;
  const [editing, setEditing] = useState(!connected);
  const [keyDraft, setKeyDraft] = useState("");
  const [endpointDraft, setEndpointDraft] = useState(endpoint ?? "");
  const [syncedEndpoint, setSyncedEndpoint] = useState(endpoint);
  if (endpoint !== syncedEndpoint) {
    setSyncedEndpoint(endpoint);
    setEndpointDraft(endpoint ?? "");
  }
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState({ key: false, endpoint: false });
  const keyField = useRef<HTMLInputElement>(null);
  const endpointField = useRef<HTMLInputElement>(null);
  const [reopened, setReopened] = useState(false);
  const queryClient = useQueryClient();
  const missingEndpoint = endpoint !== undefined && !endpointDraft.trim();
  const missingKey = catalog.needsKey && !connected && !keyDraft.trim();
  const refresh = async () => {
    await onRefresh();
    await queryClient.invalidateQueries({
      queryKey: ["agent-provider-connections"],
    });
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["provider-models", catalog.id],
      }),
      queryClient.invalidateQueries({ queryKey: ["all-provider-models"] }),
      queryClient.invalidateQueries({ queryKey: ["assistant-models"] }),
    ]);
  };
  /** The form shows its own errors; a closed row has nowhere to put one, so it raises a toast. */
  const report = (title: string, message: string) => {
    if (editing) {
      setError(message);
      return;
    }
    notify({
      id: `agent-provider-${catalog.id}`,
      title,
      description: "Try again.",
    });
  };
  const save = async () => {
    if (saving) return;
    setInvalid({ key: missingKey, endpoint: missingEndpoint });
    if (missingKey) {
      keyField.current?.focus();
      return;
    }
    if (missingEndpoint) {
      endpointField.current?.focus();
      return;
    }
    setSaving(true);
    setError("");
    let endpointSaved = false;
    let verified = false;
    try {
      if (endpoint !== undefined && endpointDraft.trim() !== endpoint) {
        await onPatchAgent(endpointPatch(catalog.id, endpointDraft.trim()));
        endpointSaved = true;
      }
      if (connected && !keyDraft.trim()) {
        const result = await window.pond.query("agent.listModels", {
          provider: catalog.id,
        });
        if (!result.ok) throw new Error(result.error);
        if (result.warning) throw new Error(result.warning);
      } else {
        const result = await window.pond.query("agent.saveKey", {
          provider: catalog.id,
          key: keyDraft.trim(),
        });
        if (!result.ok) throw new Error(result.error);
      }
      verified = true;
      if (!agent.languageModel) {
        await onPatchAgent({ languageModel: catalog.id });
      }
      setKeyDraft("");
      setRevealed(false);
      setEditing(false);
      await refresh();
    } catch (error_) {
      if (endpointSaved && !verified && endpoint !== undefined) {
        try {
          await onPatchAgent(endpointPatch(catalog.id, endpoint));
        } catch {
          setError(
            "Couldn't restore the previous endpoint. Check the settings and try again.",
          );
          return;
        }
      }
      setError(failMessage(error_, "Couldn't save provider. Try again."));
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await window.pond.query("agent.removeKey", {
        provider: catalog.id,
      });
      if (!result.ok) throw new Error("Couldn't remove provider. Try again.");
      await onPatchAgent({
        addedProviders: (agent.addedProviders ?? []).filter(
          (id) => id !== catalog.id,
        ),
      });
      await refresh();
      onRemoved?.();
    } catch {
      report(
        `Couldn't Remove ${catalog.provider}`,
        "Couldn't remove provider. Try again.",
      );
    } finally {
      setSaving(false);
    }
  };
  const cancel = () => {
    setKeyDraft("");
    setEndpointDraft(endpoint ?? "");
    setRevealed(false);
    setError("");
    setInvalid({ key: false, endpoint: false });
    if (connected) {
      setEditing(false);
      return;
    }
    void remove();
  };
  const toggleEnabled = async (enabled: boolean) => {
    setSaving(true);
    setError("");
    try {
      const result = await window.pond.query("agent.setKeyEnabled", {
        provider: catalog.id,
        enabled,
      });
      if (!result.ok) throw new Error("Couldn't update provider. Try again.");
      await refresh();
    } catch {
      report(
        `Couldn't ${enabled ? "Turn On" : "Turn Off"} ${catalog.provider}`,
        "Couldn't update provider. Try again.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Settings.Card aria-label={catalog.provider}>
      <ProviderLogo provider={catalog.id} size={20} />
      <Settings.CardTitle>{catalog.provider}</Settings.CardTitle>
      {connected ? (
        <span className={styles.status} role="img" aria-label="Connected">
          <Connected size={12} aria-hidden="true" />
        </span>
      ) : null}
      <Settings.CardAction>
        {editing ? null : (
          <Button
            type="button"
            icon
            size="xs"
            variant="ghost"
            disabled={saving}
            aria-label={`Edit ${catalog.provider}`}
            onClick={() => {
              setEditing(true);
              setReopened(true);
            }}
          >
            <Edit size={12} />
          </Button>
        )}
        <Button
          type="button"
          icon
          size="xs"
          variant="ghost"
          disabled={saving}
          aria-label={`Remove ${catalog.provider}`}
          onClick={() => void remove()}
        >
          <Trash size={12} />
        </Button>
        {setupUrl ? (
          <Button
            type="button"
            icon
            size="xs"
            variant="ghost"
            aria-label={`Open ${catalog.provider}`}
            onClick={() => {
              void window.pond.openExternal(setupUrl);
            }}
          >
            <ExternalLink size={12} />
          </Button>
        ) : null}
        <Switch.Root
          aria-label={`Enable ${catalog.provider}`}
          checked={row?.enabled !== false}
          disabled={saving}
          onCheckedChange={(enabled) => {
            void toggleEnabled(enabled);
          }}
        />
      </Settings.CardAction>
      <AnimatePresence initial={false}>
        {editing ? (
          <AnimateHeight
            key="setup"
            className={styles.setup}
            initial={reopened ? undefined : false}
            presence
          >
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <Settings.CardContent className={styles.content}>
                {apple ? (
                  <p className={styles.instructions}>
                    Uses the model built into macOS, so nothing leaves your Mac.
                    Turn on Apple Intelligence in System Settings, then connect
                    here. Fish can search and read your library but can&apos;t
                    change it.
                  </p>
                ) : subscription ? (
                  <p className={styles.instructions}>
                    {catalog.id === "codex" ? (
                      <>
                        Sign in with ChatGPT in{" "}
                        {IS_MAC ? "Terminal" : "a terminal"} using{" "}
                        <code>codex login</code>, then connect here.
                      </>
                    ) : (
                      <>
                        Sign in with your Claude plan in{" "}
                        {IS_MAC ? "Terminal" : "a terminal"} using{" "}
                        <code>claude auth login</code>, then connect here.
                      </>
                    )}{" "}
                    Uses your subscription limits. Text and Library tools are
                    supported.
                  </p>
                ) : (
                  <Field.Root
                    invalid={(invalid.key && missingKey) || undefined}
                  >
                    <Input.Root className={styles.input}>
                      <Input.Field
                        ref={keyField}
                        type={revealed ? "text" : "password"}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-label="API Key"
                        disabled={saving}
                        placeholder={`Enter your ${catalog.provider} API Key`}
                        value={keyDraft}
                        onValueChange={setKeyDraft}
                      />
                      <Input.Action>
                        <Button
                          type="button"
                          icon
                          size="xs"
                          variant="ghost"
                          aria-label={
                            revealed ? "Hide API Key" : "Show API Key"
                          }
                          aria-pressed={revealed || undefined}
                          onClick={() => setRevealed((open) => !open)}
                        >
                          {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
                        </Button>
                      </Input.Action>
                    </Input.Root>
                    {invalid.key && missingKey ? (
                      <Field.Error match>
                        Enter your {catalog.provider} API key.
                      </Field.Error>
                    ) : null}
                  </Field.Root>
                )}
                {endpoint !== undefined ? (
                  <Field.Root
                    invalid={(invalid.endpoint && missingEndpoint) || undefined}
                  >
                    <Input.Root className={styles.input}>
                      <Input.Field
                        ref={endpointField}
                        type={catalog.id === "azure" ? "text" : "url"}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-label={endpointLabel}
                        placeholder={endpointLabel}
                        disabled={saving}
                        value={endpointDraft}
                        onValueChange={setEndpointDraft}
                      />
                    </Input.Root>
                    {invalid.endpoint && missingEndpoint ? (
                      <Field.Error match>
                        {catalog.id === "azure"
                          ? "Enter the resource name."
                          : "Enter the API base URL."}
                      </Field.Error>
                    ) : null}
                  </Field.Root>
                ) : null}
                {error ? (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                ) : null}
              </Settings.CardContent>
              <Settings.CardFooter className={styles.footer}>
                <Button
                  type="button"
                  variant="text"
                  disabled={saving}
                  onClick={cancel}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="secondary" disabled={saving}>
                  {subscription || apple
                    ? "Connect"
                    : catalog.needsKey
                      ? "Save API Key"
                      : "Save"}
                </Button>
              </Settings.CardFooter>
            </form>
          </AnimateHeight>
        ) : null}
      </AnimatePresence>
    </Settings.Card>
  );
}
