import { IconEnvelope, IconTrash } from "@pond/icons";
import { Sidebar, Toggle, Tooltip } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { createElement } from "react";
import type { InboxScope } from "@/features/library/state/inbox-review";
import { notifications } from "@/features/notifications";
import { SpecMoreMenu } from "@/shared/components/spec-context-menu";
import { usePrefs } from "@/shared/state/prefs";
import { InboxDisplayMenu } from "../display";

const t = messages("library");

const UNREAD_ONLY = t("inboxUnreadOnlyLabel");

function moreItems(): Array<MenuItemSpec> {
  return [
    {
      label: t("inboxMarkAllReadLabel"),
      icon: createElement(IconEnvelope),
      onClick: () => notifications.markAllRead(),
    },
    {
      label: t("inboxDeleteReadLabel"),
      icon: createElement(IconTrash),
      variant: "destructive",
      onClick: () => notifications.removeRead(),
    },
  ];
}

export function InboxHeader({ scope }: { scope: InboxScope }) {
  const [display, patch] = usePrefs("inboxDisplay");
  const label = scope === "snoozed" ? t("inboxSnoozedLabel") : t("inboxLabel");

  return (
    <Sidebar.GroupHeader>
      <Sidebar.GroupLabel>{label}</Sidebar.GroupLabel>
      <SpecMoreMenu label={t("inboxMoreActionsLabel")} buildItems={moreItems} />
      <Tooltip label={UNREAD_ONLY} side="bottom">
        <Toggle
          icon
          size="sm"
          variant="ghost"
          pressed={display.unreadOnly}
          onPressedChange={(unreadOnly) => void patch({ unreadOnly })}
          aria-label={UNREAD_ONLY}
        >
          <IconEnvelope size={12} />
        </Toggle>
      </Tooltip>
      <InboxDisplayMenu scope={scope} />
    </Sidebar.GroupHeader>
  );
}
