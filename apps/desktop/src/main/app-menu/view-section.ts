import { messages } from "../../shared/i18n";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

const FILTERS = [
  ["viewFilterColorLabel", "color"],
  ["viewFilterDateSavedLabel", "savedAt"],
  ["viewFilterFolderLabel", "folder"],
  ["viewFilterRatingLabel", "rating"],
  ["viewFilterOrientationLabel", "shape"],
  ["viewFilterTagLabel", "tags"],
  ["viewFilterTypeLabel", "type"],
  ["viewFilterFormatLabel", "format"],
  ["viewFilterFileSizeLabel", "fileSize"],
  ["viewFilterResolutionLabel", "width"],
  ["viewFilterDurationLabel", "duration"],
  ["viewFilterAnnotationLabel", "caption"],
  ["viewFilterNoteLabel", "note"],
  ["viewFilterUrlLabel", "url"],
  ["viewFilterBpmLabel", "bpm"],
  ["viewFilterCameraLabel", "cameraModel"],
  ["viewFilterFontLabel", "fontFamily"],
] as const;

export function buildViewSection(context: AppMenuContext): AppMenuItem {
  const { accelerator, sendMenuAction } = context;

  return {
    label: t("viewMenuLabel"),
    submenu: [
      {
        label: t("viewWaterfallLabel"),
        accelerator: accelerator("view.layout-waterfall"),
        registerAccelerator: false,
        click: sendMenuAction("view.layout.waterfall"),
      },
      {
        label: t("viewGridLabel"),
        accelerator: accelerator("view.layout-grid"),
        registerAccelerator: false,
        click: sendMenuAction("view.layout.grid"),
      },
      {
        label: t("viewJustifiedLabel"),
        accelerator: accelerator("view.layout-justified"),
        registerAccelerator: false,
        click: sendMenuAction("view.layout.justified"),
      },
      {
        label: t("viewListLabel"),
        accelerator: accelerator("view.layout-list"),
        registerAccelerator: false,
        click: sendMenuAction("view.layout.list"),
      },
      {
        label: t("viewCycleLayoutLabel"),
        accelerator: accelerator("view.layout-cycle"),
        registerAccelerator: false,
        click: sendMenuAction("view.layout.cycle"),
      },
      {
        label: t("viewRandomLabel"),
        click: sendMenuAction("view.random"),
      },
      { type: "separator" },
      {
        label: t("viewToggleSidebarLabel"),
        accelerator: accelerator("view.sidebar"),
        registerAccelerator: false,
        click: sendMenuAction("view.sidebar.toggle"),
      },
      {
        label: t("viewToggleDetailsLabel"),
        accelerator: accelerator("view.inspector"),
        registerAccelerator: false,
        click: sendMenuAction("view.inspector.toggle"),
      },
      {
        label: t("viewToggleSidebarsLabel"),
        accelerator: accelerator("view.sidebars"),
        registerAccelerator: false,
        click: sendMenuAction("view.sidebars.toggle"),
      },
      {
        label: t("viewToggleSplitViewLabel"),
        accelerator: accelerator("view.split"),
        registerAccelerator: false,
        click: sendMenuAction("view.split.toggle"),
      },
      {
        label: t("viewSideBySideLabel"),
        click: sendMenuAction("view.split.side"),
      },
      {
        label: t("viewFilmstripLabel"),
        click: sendMenuAction("view.split.filmstrip"),
      },
      { type: "separator" },
      {
        label: t("viewToggleFiltersLabel"),
        click: sendMenuAction("find.filters.toggle"),
      },
      {
        label: t("viewResetFiltersLabel"),
        click: sendMenuAction("find.filters.reset"),
      },
      {
        label: t("viewFilterByLabel"),
        submenu: FILTERS.map(([key, field]) => ({
          label: t(key),
          click: sendMenuAction(`find.filter.${field}`),
        })),
      },
      { type: "separator" },
      {
        label: t("viewShowSubfolderContentLabel"),
        click: sendMenuAction("view.subfolders.toggle"),
      },
      {
        label: t("viewGrayscaleOverlayLabel"),
        accelerator: accelerator("view.grayscale"),
        registerAccelerator: false,
        click: sendMenuAction("view.grayscale"),
      },
      { type: "separator" },
      {
        label: t("viewZoomInLabel"),
        accelerator: accelerator("view.zoom-in"),
        registerAccelerator: false,
        click: sendMenuAction("view.zoom-in"),
      },
      {
        label: t("viewZoomOutLabel"),
        accelerator: accelerator("view.zoom-out"),
        registerAccelerator: false,
        click: sendMenuAction("view.zoom-out"),
      },
      {
        label: t("viewResetZoomLabel"),
        accelerator: accelerator("view.zoom-reset"),
        registerAccelerator: false,
        click: sendMenuAction("view.zoom-reset"),
      },
      { type: "separator" },
      {
        label: t("viewAppearanceLabel"),
        submenu: [
          {
            label: t("viewLightLabel"),
            click: sendMenuAction("theme.light"),
          },
          {
            label: t("viewDarkLabel"),
            click: sendMenuAction("theme.dark"),
          },
          {
            label: t("viewMatchSystemLabel"),
            click: sendMenuAction("theme.system"),
          },
        ],
      },
      { type: "separator" },
      { role: "togglefullscreen", label: t("viewToggleFullScreenLabel") },
    ],
  };
}
