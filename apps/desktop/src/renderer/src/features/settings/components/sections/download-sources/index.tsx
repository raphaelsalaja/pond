import { DOWNLOAD_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { Button, Settings } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useDownloadSettings } from "@/features/settings/components/sections/downloads";
import {
  missingVideosDescription,
  queuedVideosTitle,
  sourceDownloadSummary,
  sourceSectionId,
} from "@/features/settings/lib/download-sources";
import { openSettings } from "@/shared/lib/open-settings";
import { notify } from "@/shared/lib/toast";

const t = messages("sources");

export function DownloadSources() {
  const { data } = useDownloadSettings();
  return (
    <Settings.List>
      <Settings.ListHeader>
        {t("downloadSitesLabel", { count: DOWNLOAD_SOURCE_IDS.length })}
      </Settings.ListHeader>
      {DOWNLOAD_SOURCE_IDS.map((source) => (
        <Settings.ItemButton
          key={source}
          onClick={() => openSettings(sourceSectionId(source))}
        >
          <Settings.ItemDetails>
            <Settings.ItemTitle>{sourceLabel(source)}</Settings.ItemTitle>
            {data ? (
              <Settings.ItemDescription>
                {sourceDownloadSummary(data, source)}
              </Settings.ItemDescription>
            ) : null}
          </Settings.ItemDetails>
        </Settings.ItemButton>
      ))}
    </Settings.List>
  );
}

export function MissingVideos({ source }: { source?: ExternalSource }) {
  const [queued, setQueued] = useState(false);
  const [pending, setPending] = useState(false);
  const { data, refetch } = useQuery({
    queryKey: ["saves", "missingVideoCount", source ?? "all"],
    queryFn: () => window.pond.query("saves.missingVideoCount", { source }),
  });
  const count = data?.count ?? 0;

  const download = () => {
    setPending(true);
    void window.pond
      .query("saves.downloadMissingVideos", { source })
      .then((result) => {
        notify({
          id: "download-missing-videos",
          title: result.ok
            ? queuedVideosTitle(result.queued)
            : t("downloadVideosFailedTitle"),
        });
        if (result.ok && result.queued > 0) setQueued(true);
      })
      .catch(() =>
        notify({
          id: "download-missing-videos",
          title: t("downloadVideosFailedTitle"),
        }),
      )
      .finally(() => {
        setPending(false);
        void refetch();
      });
  };

  return (
    <Settings.List>
      <Settings.Item>
        <Settings.ItemDetails>
          <Settings.ItemTitle>
            {t("downloadMissingVideosTitle")}
          </Settings.ItemTitle>
          <Settings.ItemDescription>
            {data ? missingVideosDescription(count) : null}
          </Settings.ItemDescription>
        </Settings.ItemDetails>
        <Settings.ItemControl>
          <Button
            size="sm"
            variant="secondary"
            disabled={!data || count === 0 || queued || pending}
            onClick={download}
          >
            {queued ? t("queuedLabel") : t("downloadLabel")}
          </Button>
        </Settings.ItemControl>
      </Settings.Item>
    </Settings.List>
  );
}
