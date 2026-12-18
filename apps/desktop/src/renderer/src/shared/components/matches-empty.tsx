import { IconMagnifier } from "@pond/icons";
import { Button, Empty, EmptyPreview } from "@pond/ui";
import { messages } from "@shared/i18n";

const t = messages("search");

interface MatchesEmptyProps {
  query?: string;
  filtered?: boolean;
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
  hidden,
  onReset,
}: MatchesEmptyProps = {}) {
  const trimmed = query.trim();
  const content = copy(trimmed, filtered, hidden);
  return (
    <Empty.Root role="status" aria-live="polite">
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
      <Empty.Title>
        {trimmed
          ? t("noResultsForTitle", { query: trimmed })
          : t("noResultsTitle")}
      </Empty.Title>
      <Empty.Description>{content.description}</Empty.Description>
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
