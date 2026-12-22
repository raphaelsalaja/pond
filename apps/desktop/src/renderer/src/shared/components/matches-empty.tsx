import { IconMagnifier } from "@pond/icons";
import { Button, Empty, EmptyPreview } from "@pond/ui";
import { messages } from "@shared/i18n";

const t = messages("search");

interface MatchesEmptyProps {
  query?: string;
  filtered?: boolean;
  /** Related Saves are on screen below, so the copy can say why the page is not empty. */
  relatedShown?: boolean;
  size?: "card";
  className?: string;
  /** Counted noun the filters hide, like "12 sources", in the active language. */
  hidden?: string;
  onReset?: () => void;
}

function copy(query: string, filtered: boolean, hidden?: string) {
  if (query && filtered) {
    return {
      description: t("searchAndFiltersDescription"),
      action: t("clearSearchAndFiltersLabel"),
    };
  }
  if (filtered) {
    return {
      description: hidden
        ? t("filtersHideDescription", { hidden })
        : t("filtersDescription"),
      action: t("clearFiltersLabel"),
    };
  }
  if (query) {
    return {
      description: t("searchDescription"),
      action: t("clearSearchLabel"),
    };
  }
  return {
    description: t("emptyDescription"),
    action: t("clearSearchAndFiltersLabel"),
  };
}

export function MatchesEmpty({
  query = "",
  filtered = false,
  relatedShown = false,
  size,
  className,
  hidden,
  onReset,
}: MatchesEmptyProps = {}) {
  const trimmed = query.trim();
  const content = copy(trimmed, filtered, hidden);
  let title = t("noResultsTitle");
  if (trimmed) {
    title =
      relatedShown && !filtered
        ? t("noSavesMatchForTitle", { query: trimmed })
        : t("noResultsForTitle", { query: trimmed });
  }
  let description = content.description;
  if (relatedShown) {
    description = filtered
      ? t("filteredRelatedSavesDescription")
      : t("relatedSavesDescription");
  }
  return (
    <Empty.Root
      role="status"
      aria-live="polite"
      size={size}
      className={className}
    >
      <Empty.Media>
        <EmptyPreview.Root kind="field" layout="single">
          <EmptyPreview.Row>
            <EmptyPreview.Icon>
              <IconMagnifier size={12} />
            </EmptyPreview.Icon>
            <EmptyPreview.Line width={filtered ? 44 : 30} />
            <EmptyPreview.Line width={filtered ? 30 : 44} tone="mid" />
          </EmptyPreview.Row>
        </EmptyPreview.Root>
      </Empty.Media>
      <Empty.Title>{title}</Empty.Title>
      <Empty.Description>{description}</Empty.Description>
      {onReset ? (
        <Empty.Action>
          <Button variant="secondary" size="sm" onClick={onReset}>
            {content.action}
          </Button>
        </Empty.Action>
      ) : null}
    </Empty.Root>
  );
}
