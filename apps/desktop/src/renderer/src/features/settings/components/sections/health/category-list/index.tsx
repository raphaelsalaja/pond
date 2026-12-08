import { IconCircleCheck } from "@pond/icons";
import { Badge, Button, Settings } from "@pond/ui";
import { useState } from "react";
import { formatNumber } from "@/shared/lib/format";
import { THIS_DEVICE } from "@/shared/lib/platform";
import { categoryFact, STATUS_LABELS, statusBreakdown } from "../categories";
import type {
  HealthCategory,
  HealthCategoryId,
  HealthGroup,
  HealthStatus,
} from "../categories";
import { HealthDrilldown } from "../drilldown";
import { STATUS_TONES } from "../tones";
import { useCategoryRunning, useHealthCategories } from "../use-library-health";
import styles from "./styles.module.css";

const COUNT_PHRASES = {
  healthy: "healthy",
  pending: "pending",
  processing: "processing",
  deferred: "deferred",
  blocked: "blocked",
  failed: "failed",
  terminal: "won't retry",
  damaged: "to fix",
  unverified: "couldn't be checked",
  unchecked: "not checked",
} satisfies Record<HealthStatus, string>;

function categorySummary(category: HealthCategory): string {
  if (category.status === "unchecked") {
    return categoryFact(category.id, THIS_DEVICE);
  }
  if (category.status === "unverified" && category.entries.length === 0) {
    return "Pond couldn't read the library index. Check again.";
  }
  const breakdown = statusBreakdown(category.entries);
  if (breakdown.length === 0) {
    return category.progress > 0
      ? `${formatNumber(category.progress)} in progress.`
      : categoryFact(category.id, THIS_DEVICE);
  }
  const listed = category.entries.length;
  const parts = breakdown.map(
    ([status, count]) => `${formatNumber(count)} ${COUNT_PHRASES[status]}`,
  );
  if (category.total > listed) {
    parts.push(`${formatNumber(category.total - listed)} more`);
  }
  return `${parts.join(", ")}.`;
}

/** Each row shows a status and, when there is something to see, one Review button; the fixes live in Review, next to the Saves they change. */
function CategoryRow({
  category,
  onReview,
}: {
  category: HealthCategory;
  onReview: () => void;
}) {
  const running = useCategoryRunning(category.id);
  const quiet =
    category.status === "healthy" || category.status === "unchecked";
  return (
    <Settings.Item disabled={!category.checked}>
      <Settings.ItemDetails>
        <Settings.ItemTitle>{category.title}</Settings.ItemTitle>
        <Settings.ItemDescription>
          {categorySummary(category)}
        </Settings.ItemDescription>
      </Settings.ItemDetails>
      {category.status === "unchecked" ? null : (
        <Settings.ItemControl className={styles.control}>
          {category.status === "healthy" ? (
            <span className={styles.healthy} role="img" aria-label="Healthy">
              <IconCircleCheck />
            </span>
          ) : (
            <Badge tone={STATUS_TONES[category.status]}>
              {STATUS_LABELS[category.status]}
            </Badge>
          )}
          {!quiet && category.entries.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              loading={running}
              aria-label={`Review ${category.title}`}
              onClick={onReview}
            >
              Review
            </Button>
          ) : null}
        </Settings.ItemControl>
      )}
    </Settings.Item>
  );
}

export function HealthCategoryList({ group }: { group: HealthGroup }) {
  const { categories, downloads } = useHealthCategories();
  const [selected, setSelected] = useState<HealthCategoryId | null>(null);
  const [open, setOpen] = useState(false);
  const shown = categories.filter((category) => category.group === group);
  const active =
    categories.find((category) => category.id === selected) ?? null;
  return (
    <>
      <Settings.List>
        {shown.map((category) => (
          <CategoryRow
            key={category.id}
            category={category}
            onReview={() => {
              setSelected(category.id);
              setOpen(true);
            }}
          />
        ))}
      </Settings.List>
      <HealthDrilldown
        category={active}
        open={open && active !== null}
        onOpenChange={setOpen}
        downloads={downloads}
      />
    </>
  );
}
