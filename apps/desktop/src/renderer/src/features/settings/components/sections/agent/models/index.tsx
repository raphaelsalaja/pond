import { Button, Settings } from "@pond/ui";
import { useQueryClient } from "@tanstack/react-query";
import { savePrefsSection } from "@/shared/state/prefs";
import { LoadFailed, PREFS_LOAD_FAILED, useAgentPrefs } from "../load-failed";
import { ModelCatalogTable } from "./catalog-table";
import { ModelsLoading } from "./loading";
import { useModelsCatalog } from "./use-models-catalog";
import styles from "./styles.module.css";

export { ModelCatalogTable } from "./catalog-table";
export type { CatalogModel } from "./types";

export function ModelsSection() {
  const prefs = useAgentPrefs();
  const { agent, loaded } = prefs;
  const client = useQueryClient();
  const { connectionsPending, pending, models, errors, loadError, retry } =
    useModelsCatalog(agent);
  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>Models</Settings.Title>
          <Settings.Description>
            Choose which models your fish can use.
          </Settings.Description>
        </Settings.HeaderText>
      </Settings.Header>
      {prefs.failed ? (
        <LoadFailed
          what="Models"
          description={PREFS_LOAD_FAILED}
          onRetry={prefs.retry}
        />
      ) : !loaded || connectionsPending || (pending && !models.length) ? (
        <ModelsLoading />
      ) : loadError ? (
        <LoadFailed what="Models" description={loadError} onRetry={retry} />
      ) : (
        <Settings.Section className={styles.section}>
          {errors.length ? (
            <div className={styles.notice} role="alert">
              <span>
                {errors.length === 1
                  ? errors[0]
                  : "Some providers couldn't load models."}
              </span>
              <Button size="xs" variant="ghost" onClick={retry}>
                Try Again
              </Button>
            </div>
          ) : null}
          <ModelCatalogTable
            models={models}
            visibleByProvider={agent.visibleModelIds ?? {}}
            onSave={async (visibleModelIds) => {
              await savePrefsSection("agent", { visibleModelIds });
              await client.invalidateQueries({
                queryKey: ["assistant-models"],
              });
            }}
          />
        </Settings.Section>
      )}
    </Settings.Page>
  );
}
