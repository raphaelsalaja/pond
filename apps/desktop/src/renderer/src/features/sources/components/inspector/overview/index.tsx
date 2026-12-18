import type { Source } from "@pond/schema/db";
import { Button, Settings } from "@pond/ui";
import { messages } from "@shared/i18n";
import log from "electron-log/renderer";
import { useEffect, useMemo, useState } from "react";
import { viewAccountItems } from "@/features/library";
import { SaveStrip } from "@/features/library/save-strip";
import { ensureSaves } from "@/features/saves/pool";
import { HeroAvatar } from "@/features/sources/components/flow/detail/hero-avatar";
import type { CardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import {
  runFreshCount,
  useSourceHistory,
  useSourceOverview,
  useSourceRecent,
} from "@/features/sources/hooks/use-source-activity";
import { getSourceDef } from "@/features/sources/lib/registry";
import { formatBytes, formatNumber } from "@/shared/lib/format";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import styles from "./styles.module.css";

const t = messages("sources");

const RECENT_COUNT = 8;
const MONTH_MS = 30 * 86_400_000;

export interface SourceIdentity {
  name: string;
  handle: string | null;
  avatarUrl?: string | null;
}

function lastFetchLabel(model: CardModel): string {
  if (model.tone === "run") return t("statusFetchingLabel");
  if (model.tone === "err") return t("statusFailedLabel");
  if (model.lastText === "—") return t("neverLabel");
  return model.lastText.charAt(0).toUpperCase() + model.lastText.slice(1);
}

/** One file a watched folder imported, newest first. */
export interface SourceImport {
  at: number;
  ok: boolean;
}

function lastImportLabel(imports: ReadonlyArray<SourceImport>): string {
  const last = imports.find((entry) => entry.ok);
  if (!last) return t("neverLabel");
  const text = relativeTimeFromMs(last.at);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The source at a glance. Fetching sources count their fetch runs; a watched
 * folder passes `imports` and counts the files it imported instead.
 */
export function SourceOverview({
  id,
  source,
  identity,
  model,
  imports,
}: {
  id: string;
  source: Source;
  identity: SourceIdentity;
  model: CardModel;
  imports?: ReadonlyArray<SourceImport>;
}) {
  const changedAt = imports?.[0]?.at;
  const overview = useSourceOverview(id, changedAt);
  const recentSaves = useSourceRecent(id, changedAt);
  const history = useSourceHistory(source, id);
  const recent = useMemo(
    () => (recentSaves.data ?? []).slice(0, RECENT_COUNT),
    [recentSaves.data],
  );
  const recentKey = recent.join(",");
  useEffect(() => {
    if (recentKey) {
      void ensureSaves(recentKey.split(",")).catch((cause: unknown) => {
        log.warn("[pond sources] recent saves load failed", cause);
      });
    }
  }, [recentKey]);

  const [since] = useState(() => Date.now() - MONTH_MS);
  const runs = (history.data ?? []).filter((run) => run.ts >= since);
  const recentImports = (imports ?? []).filter((entry) => entry.at >= since);
  const attempts = imports ? recentImports.length : runs.length;
  const month = imports
    ? recentImports.filter((entry) => entry.ok).length
    : runs.reduce((sum, run) => sum + runFreshCount(run), 0);
  const succeeded = imports
    ? recentImports.filter((entry) => entry.ok).length
    : runs.filter((run) => run.outcome === "ok" || run.outcome === "noop")
        .length;
  const sourceLabel = getSourceDef(source).label;
  const subtitle =
    identity.handle && identity.handle !== identity.name
      ? `${identity.handle} · ${sourceLabel}`
      : sourceLabel;

  return (
    <div className={styles.overview}>
      <header className={styles.hero}>
        <HeroAvatar
          source={source}
          avatarUrl={identity.avatarUrl}
          size={88}
          badgeSize={24}
        />
        <div className={styles.identity}>
          <h2 className={styles.name}>{identity.name}</h2>
          <p className={styles.handle}>{subtitle}</p>
        </div>
      </header>

      <dl className={styles.stats}>
        <Stat
          label={t("savesLabel")}
          value={overview.data ? formatNumber(overview.data.saves) : "—"}
        />
        <Stat
          label={t("onDiskLabel")}
          value={overview.data ? formatBytes(overview.data.bytes) : "—"}
        />
        <Stat label={t("last30DaysLabel")} value={formatNumber(month)} />
        <Stat
          label={t("successRateLabel")}
          value={
            attempts > 0 ? `${Math.round((succeeded / attempts) * 100)}%` : "—"
          }
        />
        {imports ? (
          <Stat label={t("lastImportLabel")} value={lastImportLabel(imports)} />
        ) : (
          <Stat label={t("lastFetchLabel")} value={lastFetchLabel(model)} />
        )}
      </dl>

      <Settings.Section>
        <Settings.SectionDetails>
          <Settings.SectionTitle>{t("recentSavesTitle")}</Settings.SectionTitle>
          <Settings.SectionAction>
            <Button
              size="sm"
              variant="ghost"
              disabled={recent.length === 0}
              onClick={() => viewAccountItems(id)}
            >
              {t("showAllLabel")}
            </Button>
          </Settings.SectionAction>
        </Settings.SectionDetails>
        {recent.length > 0 ? (
          <SaveStrip ids={recent} label={t("recentSavesName")} />
        ) : (
          <p className={styles.empty}>
            {recentSaves.isPending
              ? t("loadingSavesMessage")
              : t("noSavesMessage")}
          </p>
        )}
      </Settings.Section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.stat}>
      <dt className={styles.label}>{label}</dt>
      <dd className={styles.value}>{value}</dd>
    </div>
  );
}
