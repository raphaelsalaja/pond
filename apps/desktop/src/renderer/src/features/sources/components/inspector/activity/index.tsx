import { IconHistory } from "@pond/icons";
import type { Source } from "@pond/schema/db";
import { Button, Empty, EmptyPreview, Loader, Settings } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  runFreshCount,
  useSourceHistory,
} from "@/features/sources/hooks/use-source-activity";
import type { SourceRun } from "@/features/sources/hooks/use-source-activity";
import { formatNumber } from "@/shared/lib/format";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { notify } from "@/shared/lib/toast";
import styles from "./styles.module.css";

const t = messages("sources");

function triggerLabel(trigger: string): string {
  return trigger === "cron" ? t("scheduledFetchLabel") : t("fetchLabel");
}

function outcomeLabel(run: SourceRun): string {
  switch (run.outcome) {
    case "ok":
    case "noop": {
      const fresh = runFreshCount(run);
      if (fresh === 0) return t("noNewSavesStatus");
      return t("newSavesStatus", { count: fresh, amount: formatNumber(fresh) });
    }
    case "auth_required":
      return t("signedOutStatus");
    case "rate_limited":
      return t("rateLimitedStatus");
    case "aborted":
      return run.watchdogTripped ? t("timedOutStatus") : t("stoppedStatus");
    default:
      return t("statusFailedLabel");
  }
}

function durationLabel(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return t("durationUnderSecond");
  if (seconds < 60) return t("durationSeconds", { seconds });
  const minutes = Math.floor(seconds / 60);
  return t("durationMinutes", { minutes, seconds: seconds % 60 });
}

function when(ts: number): string {
  const text = relativeTimeFromMs(ts);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

async function copyError(message: string): Promise<void> {
  const result = await window.pond.query("clipboard.writeText", {
    text: message,
  });
  notify({
    id: "source-copy-fetch-error",
    title: result.ok ? t("fetchErrorCopiedMessage") : t("copyFailedMessage"),
  });
}

export function SourceActivity({ id, source }: { id: string; source: Source }) {
  const history = useSourceHistory(source, id);
  const runs = history.data ?? [];
  if (runs.length === 0) {
    return (
      <Empty.Root size="card">
        <Empty.Media>
          {history.isPending ? (
            <Loader.Spinner />
          ) : (
            <EmptyPreview.Root layout="list">
              <EmptyPreview.Row>
                <EmptyPreview.Icon>
                  <IconHistory size={12} />
                </EmptyPreview.Icon>
                <EmptyPreview.Line width={46} />
                <EmptyPreview.Space />
                <EmptyPreview.Line width={24} tone="mid" />
              </EmptyPreview.Row>
            </EmptyPreview.Root>
          )}
        </Empty.Media>
        <Empty.Title>
          {history.isPending ? t("activityLoadingTitle") : t("noFetchesTitle")}
        </Empty.Title>
        {history.isPending ? null : (
          <Empty.Description>{t("noFetchesDescription")}</Empty.Description>
        )}
      </Empty.Root>
    );
  }
  return (
    <Settings.List>
      {runs.map((run) => {
        const failed = run.outcome === "error" && run.error;
        return (
          <Settings.Item key={run.id}>
            <Settings.ItemDetails>
              <Settings.ItemTitle>
                {triggerLabel(run.trigger)}
              </Settings.ItemTitle>
              <Settings.ItemDescription>
                {failed && run.error
                  ? run.error.message
                  : t("runSummary", {
                      when: when(run.ts),
                      duration: durationLabel(run.durationMs),
                    })}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl className={styles.control}>
              <span
                className={styles.outcome}
                data-tone={
                  run.outcome === "ok" || run.outcome === "noop"
                    ? undefined
                    : "warn"
                }
              >
                {outcomeLabel(run)}
              </span>
              {failed && run.error ? (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t("copyFetchErrorLabel")}
                  onClick={() => void copyError(run.error?.message ?? "")}
                >
                  {t("copyLabel")}
                </Button>
              ) : null}
            </Settings.ItemControl>
          </Settings.Item>
        );
      })}
    </Settings.List>
  );
}

/** One file a watched folder tried to import. */
export interface FolderImport {
  at: number;
  name: string;
  mode: "copy" | "move";
  ok: boolean;
}

function importOutcome(entry: FolderImport): string {
  if (!entry.ok) return t("statusFailedLabel");
  return entry.mode === "move" ? t("importedMovedStatus") : t("importedStatus");
}

/** A watched folder's imports, newest first: folders watch for files rather than fetch. */
export function FolderActivity({
  imports,
}: {
  imports: ReadonlyArray<FolderImport>;
}) {
  if (imports.length === 0) {
    return (
      <Empty.Root size="card">
        <Empty.Media>
          <EmptyPreview.Root layout="list">
            <EmptyPreview.Row>
              <EmptyPreview.Icon>
                <IconHistory size={12} />
              </EmptyPreview.Icon>
              <EmptyPreview.Line width={46} />
              <EmptyPreview.Space />
              <EmptyPreview.Line width={24} tone="mid" />
            </EmptyPreview.Row>
          </EmptyPreview.Root>
        </Empty.Media>
        <Empty.Title>{t("noImportsTitle")}</Empty.Title>
        <Empty.Description>{t("noImportsDescription")}</Empty.Description>
      </Empty.Root>
    );
  }
  return (
    <Settings.List>
      {imports.map((entry) => (
        <Settings.Item key={`${entry.at}:${entry.name}`}>
          <Settings.ItemDetails>
            <Settings.ItemTitle>{entry.name}</Settings.ItemTitle>
            <Settings.ItemDescription>
              {when(entry.at)}
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl className={styles.control}>
            <span
              className={styles.outcome}
              data-tone={entry.ok ? undefined : "warn"}
            >
              {importOutcome(entry)}
            </span>
          </Settings.ItemControl>
        </Settings.Item>
      ))}
    </Settings.List>
  );
}
