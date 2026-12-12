import { Button, Settings } from "@pond/ui";
import { useQueryClient } from "@tanstack/react-query";
import { savePrefsSection } from "@/shared/state/prefs";
import { LoadFailed, PREFS_LOAD_FAILED, useAgentPrefs } from "../load-failed";
import { ModelCatalogTable } from "./catalog-table";
import { ModelsLoading } from "./loading";
import { useModelsCatalog } from "./use-models-catalog";
import styles from "./styles.module.css";

export { ModelCatalogTable } from "./catalog-table";

/** The Models part of the Providers page; old `/settings/agent-models` links land on its `models` anchor. */
export function ModelsSettings() {
  const prefs = useAgentPrefs();
  const { agent, loaded } = prefs;
  const client = useQueryClient();
  const { connectionsPending, pending, models, errors, loadError, retry } =
    useModelsCatalog(agent);
  return (
    <Settings.Section
      id="models"
      aria-label="Models"
      className={styles.section}
    >
      <Settings.SectionDetails>
        <Settings.SectionTitle>Models</Settings.SectionTitle>
        <Settings.SectionDescription>
          Choose which models your fish can use.
        </Settings.SectionDescription>
      </Settings.SectionDetails>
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
        <>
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
        </>
      )}
    </Settings.Section>
  );
}
