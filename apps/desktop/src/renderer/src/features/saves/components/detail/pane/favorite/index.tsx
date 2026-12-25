import { IconHeart } from "@pond/icons";
import { Button, Tooltip } from "@pond/ui";
import { messages } from "@shared/i18n";
import { toggleFavorite } from "@/features/saves/lib/triage";
import { ShortcutKeys } from "@/shared/components/shortcut-keys";

const t = messages("saveMenu");

/** A click toggles without taking focus, so the list or grid that had it keeps its arrow keys. */
function keepFocus(event: React.MouseEvent) {
  event.preventDefault();
}

export function FavoriteButton({
  ids,
  favorited,
  disabled,
}: {
  ids: ReadonlyArray<string>;
  favorited: boolean;
  disabled: boolean;
}) {
  return (
    <Tooltip
      label={favorited ? t("unfavoriteLabel") : t("favoriteLabel")}
      shortcut={<ShortcutKeys id="save.favorite" />}
    >
      <Button
        type="button"
        icon
        size="xs"
        variant="ghost"
        aria-label={t("favoriteLabel")}
        aria-pressed={favorited}
        disabled={disabled}
        onMouseDown={keepFocus}
        onClick={() => void toggleFavorite(ids)}
      >
        <IconHeart size={12} fill={favorited ? "currentColor" : "none"} />
      </Button>
    </Tooltip>
  );
}
