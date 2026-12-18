import {
  IconArrowDown,
  IconClock,
  IconClockPlus,
  IconFolderBan,
  IconFolderOpen,
  IconNotepad,
  IconTagSlash,
  IconTrash,
} from "@pond/icons";
import { Button, Empty, EmptyPreview } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  importPaths,
  runNewAction,
} from "@/features/library/components/new-menu/actions";
import { useLibraryNav } from "@/features/library/state/library-chrome";
import type { SaveListMode } from "@/features/saves";
import { openSources } from "@/features/sources";
import { ButtonLink } from "@/shared/components/button-link";
import { formatNumber } from "@/shared/lib/format";
import styles from "./styles.module.css";

const t = messages("library");

export function LibraryEmpty() {
  return (
    <Empty.Root>
      <Empty.Media>
        <EmptyPreview.Root kind="tile" layout="spread">
          <EmptyPreview.Column>
            <EmptyPreview.Block />
            <EmptyPreview.Line width={36} />
            <EmptyPreview.Line width={24} tone="thin" />
          </EmptyPreview.Column>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{t("emptyLibraryTitle")}</Empty.Title>
      <Empty.Description>{t("emptyLibraryDescription")}</Empty.Description>
      <Empty.Action>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => openSources({ type: "new-source" })}
        >
          {t("emptyNewSourceLabel")}
        </Button>
      </Empty.Action>
    </Empty.Root>
  );
}

export function TrashEmpty() {
  return (
    <Empty.Root>
      <Empty.Media>
        <EmptyPreview.Root kind="tile" layout="single">
          <EmptyPreview.Column>
            <EmptyPreview.Block>
              <IconTrash size={12} />
            </EmptyPreview.Block>
            <EmptyPreview.Line width={32} />
          </EmptyPreview.Column>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{t("emptyTrashTitle")}</Empty.Title>
      <Empty.Description>{t("emptyTrashDescription")}</Empty.Description>
      <Empty.Action>
        <ButtonLink to="/" variant="secondary" size="sm">
          {t("emptyOpenLibraryLabel")}
        </ButtonLink>
      </Empty.Action>
    </Empty.Root>
  );
}

export function LibraryLoading() {
  return (
    <Empty.Root role="status" aria-live="polite">
      <Empty.Media>
        <div className={styles.spinner} aria-hidden="true" />
      </Empty.Media>
      <Empty.Title>{t("emptyLoadingTitle")}</Empty.Title>
      <Empty.Description>{t("emptyLoadingDescription")}</Empty.Description>
    </Empty.Root>
  );
}

export function UncategorizedEmpty() {
  return (
    <Empty.Root role="status" aria-live="polite">
      <Empty.Media>
        <EmptyPreview.Root kind="tile">
          <EmptyPreview.Column>
            <EmptyPreview.Block>
              <IconFolderBan size={12} />
            </EmptyPreview.Block>
            <EmptyPreview.Line width={36} />
            <EmptyPreview.Line width={22} tone="thin" />
          </EmptyPreview.Column>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{t("emptyUncategorizedTitle")}</Empty.Title>
      <Empty.Description>
        {t("emptyUncategorizedDescription")}
      </Empty.Description>
      <Empty.Action>
        <ButtonLink to="/" variant="secondary" size="sm">
          {t("emptyOpenLibraryLabel")}
        </ButtonLink>
      </Empty.Action>
    </Empty.Root>
  );
}

export function InboxEmpty() {
  const nav = useLibraryNav();
  if (nav?.kind === "inbox" && nav.snoozed) {
    return (
      <Empty.Root role="status" aria-live="polite">
        <Empty.Media>
          <EmptyPreview.Root>
            <EmptyPreview.Row>
              <EmptyPreview.Icon>
                <IconClock size={12} />
              </EmptyPreview.Icon>
              <EmptyPreview.Line width={46} />
              <EmptyPreview.Space />
              <EmptyPreview.Line width={24} tone="mid" />
            </EmptyPreview.Row>
          </EmptyPreview.Root>
        </Empty.Media>
        <Empty.Title>{t("emptySnoozedTitle")}</Empty.Title>
        <Empty.Description>{t("emptySnoozedDescription")}</Empty.Description>
      </Empty.Root>
    );
  }
  return (
    <Empty.Root role="status" aria-live="polite">
      <Empty.Media>
        <EmptyPreview.Root kind="panel">
          <EmptyPreview.Column>
            <EmptyPreview.Block />
            <EmptyPreview.Line width={52} />
            <EmptyPreview.Line width={34} tone="thin" />
          </EmptyPreview.Column>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{t("emptyInboxTitle")}</Empty.Title>
      <Empty.Description>{t("emptyInboxDescription")}</Empty.Description>
    </Empty.Root>
  );
}

export function FolderEmpty({
  folderId,
  downloading = 0,
}: {
  folderId?: string;
  downloading?: number;
}) {
  if (downloading > 0) {
    return (
      <Empty.Root role="status" aria-live="polite">
        <Empty.Media>
          <EmptyPreview.Root layout="list">
            <EmptyPreview.Row>
              <EmptyPreview.Icon>
                <IconArrowDown size={12} />
              </EmptyPreview.Icon>
              <EmptyPreview.Line width={56} />
              <EmptyPreview.Space />
              <EmptyPreview.Line width={22} tone="light" />
            </EmptyPreview.Row>
          </EmptyPreview.Root>
        </Empty.Media>
        <Empty.Title>
          {t("emptyDownloadingTitle", {
            count: downloading,
            number: formatNumber(downloading),
          })}
        </Empty.Title>
        <Empty.Description>
          {t("emptyDownloadingDescription")}
        </Empty.Description>
        <Empty.Action>
          <ButtonLink to="/downloads" variant="secondary" size="sm">
            {t("emptyOpenDownloadsLabel")}
          </ButtonLink>
        </Empty.Action>
      </Empty.Root>
    );
  }
  return (
    <Empty.Root role="status" aria-live="polite">
      <Empty.Media>
        <EmptyPreview.Root kind="tile" layout="spread">
          <EmptyPreview.Column>
            <EmptyPreview.Block>
              <IconFolderOpen size={12} />
            </EmptyPreview.Block>
            <EmptyPreview.Line width={34} />
          </EmptyPreview.Column>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{t("emptyFolderTitle")}</Empty.Title>
      <Empty.Description>{t("emptyFolderDescription")}</Empty.Description>
      {folderId ? (
        <Empty.Action>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void runNewAction(() => importPaths("files", folderId))
            }
          >
            {t("emptyAddFilesLabel")}
          </Button>
        </Empty.Action>
      ) : null}
    </Empty.Root>
  );
}

type LibrarySection = Exclude<SaveListMode, "library" | "trash">;

export function LibrarySectionEmpty({ mode }: { mode: LibrarySection }) {
  const content =
    mode === "untagged"
      ? {
          visual: (
            <EmptyPreview.Root kind="tile">
              <EmptyPreview.Column>
                <EmptyPreview.Block>
                  <IconTagSlash size={12} />
                </EmptyPreview.Block>
                <EmptyPreview.Line width={30} />
                <EmptyPreview.Line width={20} tone="thin" />
              </EmptyPreview.Column>
            </EmptyPreview.Root>
          ),
          title: t("emptyUntaggedTitle"),
          description: t("emptyUntaggedDescription"),
        }
      : mode === "notes"
        ? {
            visual: (
              <EmptyPreview.Root kind="tile">
                <EmptyPreview.Column>
                  <EmptyPreview.Block>
                    <IconNotepad size={12} />
                  </EmptyPreview.Block>
                  <EmptyPreview.Line width={34} />
                  <EmptyPreview.Line width={26} tone="thin" />
                </EmptyPreview.Column>
              </EmptyPreview.Root>
            ),
            title: t("emptyNotesTitle"),
            description: t("emptyNotesDescription"),
          }
        : mode === "recents"
          ? {
              visual: (
                <EmptyPreview.Root layout="list">
                  <EmptyPreview.Row>
                    <EmptyPreview.Thumb />
                    <EmptyPreview.Line width={46} />
                    <EmptyPreview.Space />
                    <EmptyPreview.Line width={24} tone="light" />
                  </EmptyPreview.Row>
                </EmptyPreview.Root>
              ),
              title: t("emptyRecentsTitle"),
              description: t("emptyRecentsDescription"),
            }
          : {
              visual: (
                <EmptyPreview.Root kind="tile" layout="spread">
                  <EmptyPreview.Column>
                    <EmptyPreview.Block>
                      <IconClockPlus size={12} />
                    </EmptyPreview.Block>
                    <EmptyPreview.Line width={38} />
                    <EmptyPreview.Line width={24} tone="thin" />
                  </EmptyPreview.Column>
                </EmptyPreview.Root>
              ),
              title: t("emptyNewSavesTitle"),
              description: t("emptyNewSavesDescription"),
            };

  return (
    <Empty.Root role="status" aria-live="polite">
      <Empty.Media>{content.visual}</Empty.Media>
      <Empty.Title>{content.title}</Empty.Title>
      <Empty.Description>{content.description}</Empty.Description>
      <Empty.Action>
        <ButtonLink to="/" variant="secondary" size="sm">
          {t("emptyOpenLibraryLabel")}
        </ButtonLink>
      </Empty.Action>
    </Empty.Root>
  );
}
