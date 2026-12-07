import { IconFolder, IconHeart, IconTag } from "@pond/icons";
import { Button, PickerPanel, Tooltip } from "@pond/ui";
import { useState } from "react";
import type { RefObject } from "react";
import { ReviewFolderPicker } from "@/features/library/components/inbox-review/collections";
import type { FolderChoice } from "@/features/library/components/inbox-review/collections";
import {
  changeSaveFolders,
  setSaveTags,
  toggleFavorite,
} from "@/features/saves";
import type { Save } from "@/features/saves/types";
import { TagMenu } from "@/features/tags";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";

interface FilingProps {
  save: Save;
  /** Show Another, which takes focus back after every action. */
  home: RefObject<HTMLButtonElement | null>;
}

/** A click files without taking focus, so Show Another keeps it. */
function keepFocus(event: React.MouseEvent) {
  event.preventDefault();
}

/** A click outside a picker leaves focus on the overlay itself, where Enter would do nothing. */
function settleFocus(home: FilingProps["home"]) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.role === "dialog") {
      home.current?.focus();
    }
  });
}

/** Light filing for the shown Save: Favorite, a Folder and Tags, without leaving Rediscover. */
export function RediscoverFiling({ save, home }: FilingProps) {
  return (
    <>
      <Favorite save={save} home={home} />
      <Folder save={save} home={home} />
      <Tags save={save} home={home} />
    </>
  );
}

function Favorite({ save, home }: FilingProps) {
  const favorited = save.favorite === true;
  return (
    <Tooltip label={favorited ? "Unfavorite" : "Favorite"} side="bottom">
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label="Favorite"
        aria-pressed={favorited}
        onMouseDown={keepFocus}
        onClick={() => {
          home.current?.focus();
          void toggleFavorite([save.id]);
        }}
      >
        <IconHeart fill={favorited ? "currentColor" : "none"} />
      </Button>
    </Tooltip>
  );
}

function Folder({ save, home }: FilingProps) {
  const [open, setOpen] = useState(false);
  function file(folders: ReadonlyArray<FolderChoice>) {
    void changeSaveFolders({
      saveIds: [save.id],
      add: folders,
      remove: [],
    }).catch(() =>
      notify({ id: "rediscover-folder", title: "Couldn't add to the folder" }),
    );
  }
  return (
    <ReviewFolderPicker
      saveId={save.id}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) settleFocus(home);
      }}
      onFile={file}
      side="bottom"
      finalFocus={home}
      trigger={
        <Button icon size="sm" variant="ghost" aria-label="Add to Folder">
          <IconFolder />
        </Button>
      }
    />
  );
}

function Tags({ save, home }: FilingProps) {
  const [open, setOpen] = useState(false);
  const [preferences] = usePrefs("tagPicker");
  const applied = new Set(save.tags.map((tag) => tag.toLowerCase()));

  async function toggle(name: string) {
    const cleaned = name.trim();
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();
    await setSaveTags(
      save.id,
      applied.has(lower)
        ? save.tags.filter((tag) => tag.toLowerCase() !== lower)
        : [...save.tags, cleaned],
    );
  }

  return (
    <PickerPanel.Root
      open={open}
      onOpenChange={(next, details) => {
        if (
          !next &&
          preferences.pinned &&
          (details.reason === "outside-press" || details.reason === "focus-out")
        ) {
          details.cancel();
          return;
        }
        setOpen(next);
        if (!next) settleFocus(home);
      }}
    >
      <PickerPanel.Trigger
        render={
          <Button icon size="sm" variant="ghost" aria-label="Add Tags">
            <IconTag />
          </Button>
        }
      />
      <PickerPanel.Portal>
        <PickerPanel.Positioner side="bottom" align="end">
          <PickerPanel.Popup aria-label="Add Tags" finalFocus={home}>
            <TagMenu
              appliedKeys={applied}
              onToggle={toggle}
              allowCreate
              recommendedNames={save.suggestedTags ?? []}
              layout={preferences.layout}
              gridSize={preferences.gridSize}
              showStarred={preferences.showStarred}
              showRecently={preferences.showRecently}
              showRecommended={preferences.showRecommended}
              showCounts={false}
              pinned={preferences.pinned}
            />
          </PickerPanel.Popup>
        </PickerPanel.Positioner>
      </PickerPanel.Portal>
    </PickerPanel.Root>
  );
}
