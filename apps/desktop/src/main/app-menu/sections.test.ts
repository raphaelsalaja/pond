import { SOURCES } from "@pond/schema/source-ids";
import { sourceLabel } from "@pond/schema/sources";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../../shared/i18n";
import { resolveShortcuts } from "../../shared/shortcuts";
import { menuAccelerator } from "../lib/menu-accelerator";
import { buildEditSection } from "./edit-section";
import { buildFileSection } from "./file-section";
import { buildLibrarySection } from "./library-section";
import { buildGoSection, buildHistorySection } from "./navigation-sections";
import { buildOrganizeSection } from "./organize-section";
import {
  buildApplicationSections,
  buildDeveloperSections,
  buildHelpSection,
  buildSettingsItem,
  buildWindowSection,
} from "./system-sections";
import { buildAppMenuTemplate } from "./template";
import type { AppMenuItem } from "./types";
import type { AppMenuContext } from "./types";
import { buildViewSection } from "./view-section";

const noOp = () => undefined;

function createContext({
  isMac,
  isPackaged,
}: {
  isMac: boolean;
  isPackaged: boolean;
}): AppMenuContext {
  return {
    accelerator: (id) => id,
    appName: "Pond",
    connectToServer: noOp,
    developer: {
      toggleReactScan: noOp,
    },
    edit: {
      copy: noOp,
      cut: noOp,
      paste: noOp,
      redo: noOp,
      selectAll: noOp,
      undo: noOp,
    },
    isMac,
    isPackaged,
    navTo: () => noOp,
    openExternalUrl: () => noOp,
    openLibraryInNewWindow: noOp,
    openLibraryWindow: noOp,
    openRecent: () => noOp,
    rescanLibrary: noOp,
    reloadLibrary: noOp,
    revealLibrary: noOp,
    sendMenuAction: () => noOp,
    showLogs: noOp,
    verifyLibrary: noOp,
  };
}

describe("app menu sections", () => {
  it("keeps platform sections conditional", () => {
    const mac = createContext({ isMac: true, isPackaged: true });
    const settingsItem = buildSettingsItem(mac);

    expect(buildApplicationSections(mac, settingsItem)).toEqual([
      expect.objectContaining({
        label: "Pond",
        submenu: expect.arrayContaining([
          expect.objectContaining({ role: "about", label: "About Pond" }),
          expect.objectContaining({ label: "Check for Updates" }),
        ]),
      }),
    ]);
    expect(buildDeveloperSections(mac)).toEqual([]);

    const development = createContext({
      isMac: false,
      isPackaged: false,
    });
    expect(
      buildApplicationSections(development, buildSettingsItem(development)),
    ).toEqual([]);
    expect(buildDeveloperSections(development)).toMatchObject([
      { label: "Developer" },
    ]);

    expect(buildHelpSection(development).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "about", label: "About Pond" }),
        expect.objectContaining({ label: "Show Logs in File Explorer" }),
      ]),
    );
  });

  it("checks for updates from the application menu instead of opening Settings", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const actions: Array<string> = [];
    const navigated: Array<string> = [];
    context.sendMenuAction = (id) => {
      actions.push(id);
      return () => undefined;
    };
    context.navTo = (path) => {
      navigated.push(path);
      return () => undefined;
    };
    buildApplicationSections(context, buildSettingsItem(context));
    expect(navigated).not.toContain("/settings/general");
    expect(actions).toContain("updates.check");
  });

  it("exposes Windows Settings and Quit in conventional menus", () => {
    const context = createContext({ isMac: false, isPackaged: true });
    const settings = buildSettingsItem(context);
    expect(buildEditSection(context, settings).submenu).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Settings" })]),
    );
    expect(buildFileSection(context).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Reveal in File Explorer" }),
        expect.objectContaining({ role: "quit" }),
      ]),
    );
    expect(buildWindowSection(context).submenu).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: "close" })]),
    );
  });

  it("keeps navigation and empty history labels", () => {
    const context = createContext({ isMac: true, isPackaged: true });

    expect(buildGoSection(context)).toEqual(
      expect.objectContaining({
        label: "Go",
        submenu: expect.arrayContaining([
          expect.objectContaining({
            label: "Back",
            registerAccelerator: false,
          }),
          expect.objectContaining({
            label: "Forward",
            registerAccelerator: false,
          }),
        ]),
      }),
    );
    expect(buildHistorySection(context, [])).toEqual({
      label: "History",
      submenu: [{ label: "No Recent Items", enabled: false }],
    });
    expect(
      buildHistorySection(context, [{ id: "save-1", title: "First Save" }]),
    ).toMatchObject({
      label: "History",
      submenu: [
        { label: "First Save" },
        { type: "separator" },
        { label: "Clear History" },
      ],
    });
  });

  it("orders first-party native menu sections", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const template = buildAppMenuTemplate(context, []);
    expect(template.map((item) => item.label)).toEqual([
      "Pond",
      "File",
      "Edit",
      "Organize",
      "View",
      "Go",
      "History",
      "Library",
      "Window",
      "Help",
    ]);
  });

  it("backfills Window and Help commands", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const externalUrls: Array<string> = [];
    context.openExternalUrl = (url) => {
      externalUrls.push(url);
      return () => undefined;
    };
    expect(buildWindowSection(context).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Library Window" }),
        expect.objectContaining({ role: "front" }),
      ]),
    );
    expect(buildWindowSection(context).submenu).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ role: "close" })]),
    );
    expect(buildViewSection(context).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "togglefullscreen" }),
      ]),
    );
    expect(buildHelpSection(context).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Keyboard Shortcuts" }),
        expect.objectContaining({ label: "What's New" }),
        expect.objectContaining({ label: "Export Debug Report" }),
        expect.objectContaining({ label: "Report an Issue" }),
      ]),
    );
    expect(externalUrls).toContain(
      "https://github.com/raphaelsalaja/pond/issues",
    );
  });

  it("dispatches native File, Edit, Organize, and View actions", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const actions: Array<string> = [];
    context.sendMenuAction = (id) => {
      actions.push(id);
      return () => undefined;
    };
    const settingsItem = buildSettingsItem(context);
    buildFileSection(context);
    buildEditSection(context, settingsItem);
    buildOrganizeSection(context);
    buildViewSection(context);

    expect(actions).toEqual(
      expect.arrayContaining([
        "library.new-smart-folder-group",
        "library.import-eagle",
        "save.export-files",
        "save.export-converted",
        "save.export-eagle-package",
        "save.export-pond-package",
        "save.export-csv",
        "selection.select-all",
        "selection.clear",
        "selection.invert",
        "save.copy-name",
        "save.copy-file-path",
        "save.copy-pond-link",
        "save.remove-current-folder",
        "find.search",
        "find.search-all",
        "library.search",
        "find.filters.toggle",
        "find.filters.reset",
        "find.visual-search",
        "organize.rating.0",
        "organize.rating.5",
        "organize.favorite",
        "organize.add-to-multiple-folders",
        "organize.add-to-recent-folder",
        "organize.clear-tags",
        "organize.copy-tags",
        "organize.paste-tags",
        "organize.mark-processed",
        "organize.snooze",
      ]),
    );
  });

  it("lets the focused collection own the Select All shortcut", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const edit = buildEditSection(context, buildSettingsItem(context));
    const submenu = edit.submenu;
    if (!Array.isArray(submenu)) throw new Error("Missing Edit submenu");

    expect(submenu.find((item) => item.label === "Select All")).toMatchObject({
      accelerator: "CmdOrCtrl+A",
      registerAccelerator: false,
    });
  });

  it("uses the save action language in native menus", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const file = buildFileSection(context).submenu ?? [];
    const organize = buildOrganizeSection(context).submenu ?? [];

    expect(file).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Open Original in Browser" }),
        expect.objectContaining({ label: "Refresh from Source" }),
      ]),
    );
    expect(organize).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Add Tags" })]),
    );
  });

  it("lists each command in only one menu", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const actions: Array<string> = [];
    context.sendMenuAction = (id) => {
      actions.push(id);
      return () => undefined;
    };
    buildAppMenuTemplate(context, []);
    const repeated = actions.filter(
      (id, index) => actions.indexOf(id) !== index,
    );
    expect(repeated).toEqual([]);
  });

  it("groups File actions like the tray menu without navigation", () => {
    const context = createContext({ isMac: true, isPackaged: true });
    const file = buildFileSection(context).submenu;
    if (!Array.isArray(file)) throw new Error("Missing File submenu");
    const newMenu = file.find((item) => item.label === "New");
    const importMenu = file.find((item) => item.label === "Import");

    expect(newMenu).toMatchObject({
      submenu: [
        { label: "New Folder" },
        { label: "New Smart Folder" },
        { label: "New Smart Folder Group" },
        { label: "New Watched Folder" },
        { type: "separator" },
        { label: "New Note" },
        { type: "separator" },
        { label: "New Tag" },
        { label: "New Tag Group" },
      ],
    });
    expect(importMenu).toMatchObject({
      submenu: [
        { label: "Import Files" },
        { label: "Import Folders" },
        { label: "Import from Links" },
        { label: "Download Video or Audio" },
        { label: "Import from Clipboard" },
        { type: "separator" },
        { label: "Import Bookmarks" },
        { label: "Import mymind" },
        { label: "Import Zotero" },
        { label: "Import Data Export" },
        { label: "Import Page Assets" },
        { type: "separator" },
        { label: "Import Eagle Library" },
        { label: "Import Pond Package" },
      ],
    });
    expect(file).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Sources" }),
        expect.objectContaining({ label: "Library" }),
      ]),
    );
    expect(buildLibrarySection(context).submenu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "New Source" }),
        expect.objectContaining({ label: "New Watch" }),
        expect.objectContaining({ label: "Find Duplicates" }),
        expect.objectContaining({ label: "Rescan Library" }),
        expect.objectContaining({ label: "Verify Integrity" }),
      ]),
    );
    expect(file).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Navigate" })]),
    );
    expect(file).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "New Folder" }),
        expect.objectContaining({ label: "Import Files" }),
      ]),
    );
  });

  it("omits unmodified typing accelerators from native menus", () => {
    const bindings = resolveShortcuts({ profile: "pond", overrides: {} });
    const context = createContext({ isMac: true, isPackaged: true });
    context.accelerator = (id) => menuAccelerator(bindings[id]);
    const view = buildViewSection(context).submenu;
    const file = buildFileSection(context).submenu;
    if (!Array.isArray(view) || !Array.isArray(file)) {
      throw new Error("Missing menu sections");
    }
    expect(view.find((item) => item.label === "Waterfall")?.accelerator).toBe(
      undefined,
    );
    expect(
      view.find((item) => item.label === "Toggle Sidebar")?.accelerator,
    ).toBe(undefined);
    expect(
      file.find((item) => item.label === "Open with Default App")?.accelerator,
    ).toBe(undefined);
    const edit = buildEditSection(context, buildSettingsItem(context)).submenu;
    if (!Array.isArray(edit)) throw new Error("Missing Edit submenu");
    expect(edit.find((item) => item.label === "Search Pond")?.accelerator).toBe(
      "CommandOrControl+K",
    );
  });
});

function menuLabels(items: ReadonlyArray<AppMenuItem>): Array<string> {
  return items.flatMap((item) => {
    const own = item.label === undefined ? [] : [item.label];
    const submenu = Array.isArray(item.submenu) ? menuLabels(item.submenu) : [];
    return [...own, ...submenu];
  });
}

/** Names that read the same in every language: Pond's own names, units and other products. */
const UNTRANSLATED = new Set([
  "Pond",
  "Fish",
  "BPM",
  "URL",
  "Google Lens",
  "Yandex",
  "TinEye",
  "SauceNAO",
  ...SOURCES.map((source) => sourceLabel(source)),
]);

describe("app menu in Simplified Chinese", () => {
  afterEach(() => setLocale("en"));

  it.each([
    { platform: "macOS", isMac: true },
    { platform: "Windows", isMac: false },
  ])("translates every label on $platform", ({ isMac }) => {
    const context = createContext({ isMac, isPackaged: false });
    const english = menuLabels(buildAppMenuTemplate(context, []));
    setLocale("zh-CN");
    const chinese = menuLabels(buildAppMenuTemplate(context, []));

    expect(chinese).toHaveLength(english.length);
    const untranslated = chinese.filter(
      (label, index) => label === english[index] && !UNTRANSLATED.has(label),
    );
    expect(untranslated).toEqual([]);
    expect(chinese).toEqual(
      expect.arrayContaining(["文件", "编辑", "前往", "窗口", "帮助"]),
    );
  });
});

/** Search engines that keep their Latin brand names in Korean. */
const KOREAN_UNTRANSLATED = new Set([
  ...UNTRANSLATED,
  "Bing",
  "Baidu",
  "Sogou",
]);

describe("app menu in Korean", () => {
  afterEach(() => setLocale("en"));

  it.each([
    { platform: "macOS", isMac: true },
    { platform: "Windows", isMac: false },
  ])("translates every label on $platform", ({ isMac }) => {
    const context = createContext({ isMac, isPackaged: false });
    const english = menuLabels(buildAppMenuTemplate(context, []));
    setLocale("ko");
    const korean = menuLabels(buildAppMenuTemplate(context, []));

    expect(korean).toHaveLength(english.length);
    const untranslated = korean.filter(
      (label, index) =>
        label === english[index] && !KOREAN_UNTRANSLATED.has(label),
    );
    expect(untranslated).toEqual([]);
    expect(korean).toEqual(
      expect.arrayContaining(["파일", "편집", "이동", "창", "도움말"]),
    );
  });
});
