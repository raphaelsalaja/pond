import { CHROME_WEB_STORE_URL, FIREFOX_ADDONS_URL } from "@pond/schema/native";
import { z } from "zod";
import { onMessage } from "@/utils/messaging";
import { ensureSettings, getSettings, watchSettings } from "@/utils/settings";
import {
  clearBadge,
  flashBadge,
  forgetBadgeTab,
  showSavedBadge,
} from "./badge";
import { onTabSaved, saveFromSite } from "./capture";
import { libraryTargets, probeLibrary } from "./library";
import { createMenus, handleCommand, handleMenuClick } from "./menus";
import {
  endSavedPosts,
  startSavedPosts,
  takeSavedPostsPage,
} from "./saved-posts";
import { startSavedState } from "./saved-state";
import { startSessionConnect, startSessionFollow } from "./session";
import { syncSettings } from "./settings";
import { applyToolbarAction, createToolbarApply } from "./toolbar";
import { handleGesture, handleOverlayResult, runTool } from "./tools";

const STORE_URL = import.meta.env.FIREFOX
  ? FIREFOX_ADDONS_URL
  : CHROME_WEB_STORE_URL;

const pondPathSchema = z
  .string()
  .regex(/^(?:item|folder|search|settings)(?:\/[\w-]+)*$/)
  .optional();

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void ensureSettings().then(() => {
      clearBadge();
      createMenus();
    });
  });
  browser.runtime.onStartup.addListener(clearBadge);

  const applyCurrentToolbar = createToolbarApply({
    read: async () => (await getSettings()).toolbar,
    apply: applyToolbarAction,
  });
  void syncSettings().finally(() => void applyCurrentToolbar());
  watchSettings(() => void applyCurrentToolbar());

  browser.action?.onClicked.addListener((tab) => {
    void runTool(tab, "page");
  });
  browser.contextMenus.onClicked.addListener(handleMenuClick);
  browser.commands?.onCommand.addListener((command) => {
    void handleCommand(command);
  });

  onMessage("log", ({ data }) => {
    /* oxlint-disable no-console -- Content-script logs relay to the service worker console; the extension has no logger. */
    const fn =
      data.level === "error"
        ? console.error
        : data.level === "warn"
          ? console.warn
          : console.info;
    /* oxlint-enable no-console */
    fn("[pond]", data.message, data.data);
  });

  onMessage("capture", ({ data, sender }) =>
    saveFromSite(data, sender.tab?.id),
  );

  onMessage("runTool", async ({ data }) => {
    const tab = await browser.tabs.get(data.tabId);
    return runTool(tab, data.tool);
  });

  onMessage("overlayResult", ({ data, sender }) =>
    handleOverlayResult(data, sender.tab),
  );

  onMessage("savedPostsStart", ({ data, sender }) =>
    startSavedPosts(data, sender.tab?.id),
  );
  onMessage("savedPostsPage", ({ data, sender }) =>
    takeSavedPostsPage(data, sender.tab?.id),
  );
  onMessage("savedPostsEnd", ({ data, sender }) =>
    endSavedPosts(data, sender.tab?.id),
  );
  onMessage("gesture", ({ data, sender }) => handleGesture(data, sender.tab));
  onMessage("probe", () => probeLibrary());
  onMessage("libraryTargets", () => libraryTargets());

  onMessage("openPond", async ({ data }) => {
    const path = pondPathSchema.safeParse(data);
    if (!path.success) return false;
    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    const url = `pond://${path.data ?? ""}`;
    try {
      if (tab?.id !== undefined) await browser.tabs.update(tab.id, { url });
      else await browser.tabs.create({ url });
      return true;
    } catch (error) {
      // oxlint-disable-next-line no-console -- Service worker console is the only diagnostics sink in the extension.
      console.error("[pond] openPond failed", error);
      return false;
    }
  });

  onMessage("openStore", async () => {
    await browser.tabs.create({ url: STORE_URL });
  });

  startSessionConnect(() => flashBadge(undefined, "saved"));
  startSessionFollow();
  startSavedState({
    paint: showSavedBadge,
    forgetTab: forgetBadgeTab,
    onTabSaved,
  });
});
