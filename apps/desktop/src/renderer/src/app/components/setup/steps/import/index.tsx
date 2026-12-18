import {
  IconDownload,
  IconFile,
  IconFolderImport,
  IconGlobe,
} from "@pond/icons";
import { Button, ContentRow, Loader } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  importBookmarks,
  importDataExport,
  importEagle,
  importEaglePackage,
  importLegacyLibrary,
  importMymind,
  importZotero,
  importPaths,
  importPondPackage,
  runNewAction,
} from "@/features/library/components/new-menu/actions";
import styles from "./styles.module.css";

const t = messages("onboarding");

interface ImportSource {
  id: string;
  title: string;
  run: () => Promise<void>;
}

interface FeaturedSource extends ImportSource {
  description: string;
  icon: ReactNode;
}

const FEATURED: ReadonlyArray<FeaturedSource> = [
  {
    id: "eagle",
    title: t("importEagleTitle"),
    description: t("importEagleDescription"),
    icon: <IconDownload />,
    run: importEagle,
  },
  {
    id: "mymind",
    title: "mymind",
    description: t("importMymindDescription"),
    icon: <IconFolderImport />,
    run: importMymind,
  },
  {
    id: "bookmarks",
    title: t("importBookmarksTitle"),
    description: t("importBookmarksDescription"),
    icon: <IconGlobe />,
    run: importBookmarks,
  },
  {
    id: "files",
    title: t("importFilesTitle"),
    description: t("importFilesDescription"),
    icon: <IconFile />,
    run: () => importPaths("files"),
  },
];

const MORE: ReadonlyArray<ImportSource> = [
  {
    id: "data-export",
    title: t("importDataExportTitle"),
    run: importDataExport,
  },
  { id: "zotero", title: "Zotero", run: importZotero },
  {
    id: "folders",
    title: t("importFoldersTitle"),
    run: () => importPaths("folders"),
  },
  {
    id: "eagle-package",
    title: t("importEaglePackageTitle"),
    run: importEaglePackage,
  },
  {
    id: "pond-package",
    title: t("importPondPackageTitle"),
    run: importPondPackage,
  },
  ...(["ArtStation", "Huaban", "Pixave", "Inboard"] as const).map((source) => ({
    id: source.toLowerCase(),
    title: source,
    run: () => importLegacyLibrary(source),
  })),
];

export function Imports() {
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());

  const start = async ({ id, run }: ImportSource) => {
    if (running.has(id)) return;
    setRunning((current) => new Set(current).add(id));
    await runNewAction(run);
    setRunning((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };

  return (
    <div className={styles.root}>
      <div className={styles.featured}>
        {FEATURED.map((source) => {
          const busy = running.has(source.id);
          return (
            <Button
              key={source.id}
              variant="bare"
              width="full"
              className={styles.card}
              aria-label={t("importSourceName", { source: source.title })}
              aria-busy={busy || undefined}
              disabled={busy}
              onClick={() => void start(source)}
            >
              <ContentRow.Media className={styles.icon}>
                {source.icon}
              </ContentRow.Media>
              <ContentRow.Content>
                <ContentRow.Title>{source.title}</ContentRow.Title>
                <ContentRow.Description>
                  {source.description}
                </ContentRow.Description>
              </ContentRow.Content>
              {busy ? <Loader.Spinner className={styles.spinner} /> : null}
            </Button>
          );
        })}
      </div>
      <div className={styles.more}>
        <span className={styles.label}>{t("importMoreHint")}</span>
        {MORE.map((source) => (
          <Button
            key={source.id}
            size="sm"
            variant="secondary"
            loading={running.has(source.id)}
            aria-label={t("importSourceName", { source: source.title })}
            onClick={() => void start(source)}
          >
            {source.title}
          </Button>
        ))}
      </div>
    </div>
  );
}
