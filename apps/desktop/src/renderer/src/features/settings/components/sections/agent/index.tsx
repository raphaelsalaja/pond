import { Loader, Settings } from "@pond/ui";
import log from "electron-log/renderer";
import { useCallback, useEffect, useState } from "react";
import { savePrefsSection } from "@/shared/state/prefs";
import { LoadFailed, PREFS_LOAD_FAILED, useAgentPrefs } from "./load-failed";
import { ModelsSettings } from "./models";
import {
  addedProvidersWith,
  GROUPS,
  ProviderSettings,
} from "./provider-settings";
import { keyRowsSchema } from "./types";
import type { KeyRow } from "./types";
import styles from "./styles.module.css";

async function loadKeys(): Promise<Array<KeyRow>> {
  return keyRowsSchema.parse(await window.pond.query("agent.keys", {}));
}

function ProvidersLoading() {
  return (
    <>
      <Loader.Root className={styles.status}>Loading providers</Loader.Root>
      {GROUPS.map((group) => (
        <Settings.Section key={group.title} aria-hidden="true">
          <Settings.SectionDetails>
            <Settings.SectionTitle>{group.title}</Settings.SectionTitle>
          </Settings.SectionDetails>
          <Settings.List>
            <Settings.Card className={styles.pending}>
              <span className={styles.bone} data-part="logo" />
              <span className={styles.bone} data-part="title" />
              <span className={styles.bone} data-part="control" />
            </Settings.Card>
            <Settings.Card className={styles.pending}>
              <span className={styles.bone} data-part="logo" />
              <span className={styles.bone} data-part="title" />
              <span className={styles.bone} data-part="control" />
            </Settings.Card>
          </Settings.List>
        </Settings.Section>
      ))}
    </>
  );
}

export function AgentSection() {
  const prefs = useAgentPrefs();
  const { agent, loaded } = prefs;
  const [keysFailed, setKeysFailed] = useState(false);
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [keys, setKeys] = useState<Array<KeyRow>>([]);

  const showKeys = useCallback((rows: Array<KeyRow>) => {
    setKeys(rows);
    setKeysLoaded(true);
    setKeysFailed(false);
  }, []);

  const refresh = useCallback(async () => {
    showKeys(await loadKeys());
  }, [showKeys]);

  const fail = useCallback((cause: unknown) => {
    log.error(cause);
    setKeysFailed(true);
  }, []);

  useEffect(() => {
    void loadKeys()
      .then((rows) => {
        showKeys(rows);
      })
      .catch(fail);
  }, [showKeys, fail]);

  const retry = () => {
    if (prefs.failed) prefs.retry();
    if (!keysFailed) return;
    setKeysFailed(false);
    void refresh().catch(fail);
  };

  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>Providers</Settings.Title>
          <Settings.Description>
            Connect the AI providers your fish use, then choose which of their
            models they can pick.
          </Settings.Description>
        </Settings.HeaderText>
      </Settings.Header>

      {loaded && keysLoaded ? (
        <ProviderSettings
          agent={agent}
          keys={keys}
          onAdd={(provider) => {
            void savePrefsSection("agent", {
              addedProviders: addedProvidersWith(
                agent.addedProviders,
                keys,
                provider,
              ),
            });
          }}
          onPatchAgent={(patch) => savePrefsSection("agent", patch)}
          onRefresh={refresh}
        />
      ) : prefs.failed || keysFailed ? (
        <LoadFailed
          what="Providers"
          description={
            prefs.failed
              ? PREFS_LOAD_FAILED
              : "Pond couldn't read your provider connections. Try again."
          }
          onRetry={retry}
        />
      ) : (
        <ProvidersLoading />
      )}
      {loaded && keysLoaded ? <ModelsSettings /> : null}
    </Settings.Page>
  );
}
