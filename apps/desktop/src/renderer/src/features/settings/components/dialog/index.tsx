import { Dialog, Sidebar } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { SettingsDetail } from "@/features/settings/components/detail";
import { prefetchProviderModels } from "@/features/settings/components/sections/agent/models/queries";
import { SettingsSidebar } from "@/features/settings/components/sidebar";
import { SECTION_PRELOADS } from "@/features/settings/lib/sections";
import { preloadWhenIdle } from "@/shared/lib/lazy-with-preload";
import {
  settingsDialog,
  useSettingsDialog,
} from "@/shared/state/settings-dialog";
import styles from "./styles.module.css";

const t = messages("settings");

/** Settings opens over the page the user was on; closing it leaves them there. */
export function SettingsDialog() {
  const { open, section, hash, request } = useSettingsDialog();
  const queryClient = useQueryClient();
  useEffect(() => preloadWhenIdle(...SECTION_PRELOADS), []);
  /** Model lists come from each provider over the network, so they start loading as Settings opens. */
  useEffect(() => {
    if (open) void prefetchProviderModels(queryClient);
  }, [open, queryClient]);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) settingsDialog.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup className={styles.popup} aria-label={t("dialogLabel")}>
          <Sidebar.Root className={styles.sidebar}>
            <SettingsSidebar activeSection={section} />
          </Sidebar.Root>
          <div className={styles.island}>
            <div
              key={section}
              className={styles.page}
              data-scroll-fade="vertical"
            >
              <SettingsDetail section={section} hash={hash} request={request} />
            </div>
          </div>
          <Dialog.Close />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
