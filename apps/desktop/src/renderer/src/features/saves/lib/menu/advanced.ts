import { IconCopyId, IconFile, IconImage } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { clipEmbeddingVersion, embeddingDimensions } from "@shared/embeddings";
import { messages } from "@shared/i18n";
import { createElement } from "react";
import bingLogo from "@/assets/logos/reverse-search/bing.png";
import googleLensLogo from "@/assets/logos/reverse-search/google-lens.svg";
import sauceNaoLogo from "@/assets/logos/reverse-search/saucenao.png";
import tineyeLogo from "@/assets/logos/reverse-search/tineye.png";
import yandexLogo from "@/assets/logos/reverse-search/yandex.png";
import { copyId } from "@/features/saves/lib/actions";
import { setFontActivation } from "@/features/saves/lib/font-activation";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import {
  REVERSE_SEARCH_ENGINES,
  reverseImageSearch,
} from "@/features/saves/lib/reverse-image-search";
import {
  copyIdsForSelection,
  reverseImageSearchForSelection,
} from "@/features/saves/lib/selection";
import type { Save } from "@/features/saves/types";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { buildDetailItems } from "./details";
import { ExtensionField } from "./extension-field";
import { glyph, notifyCopy } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

function reverseSearchLogo(
  key: (typeof REVERSE_SEARCH_ENGINES)[number]["key"],
): string | null {
  switch (key) {
    case "google-lens":
      return googleLensLogo;
    case "yandex":
      return yandexLogo;
    case "bing":
      return bingLogo;
    case "tineye":
      return tineyeLogo;
    case "saucenao":
      return sauceNaoLogo;
    case "baidu":
    case "sogou":
      return null;
  }
}

function combinableImageCount(items: ReadonlyArray<Save>): number {
  return items.filter((item) =>
    item.files.some(
      (file) =>
        file.mimeType === "image/png" ||
        file.mimeType === "image/jpeg" ||
        file.mimeType === "image/jpg" ||
        /\.(png|jpe?g)$/i.test(file.path),
    ),
  ).length;
}

function hasCompatibleMediaEmbedding(save: Save): boolean {
  return (
    save.clipModel === clipEmbeddingVersion() &&
    save.clipEmbedding?.length === embeddingDimensions()
  );
}

export function buildReverseSearchItems({
  save,
  ids,
  batch,
  hasHttpUrl,
  hasImageFile,
  textOnly,
}: SaveMenuContext): Array<MenuItemSpec> {
  return [
    {
      label: t("findSimilarSavesLabel"),
      icon: glyph(IconImage),
      hidden: batch || !hasCompatibleMediaEmbedding(save),
      onClick: () =>
        saveLibraryBridge.setVisualProbe({
          id: save.id,
          label: save.title?.trim() || t("selectedSaveLabel"),
        }),
    },
    ...REVERSE_SEARCH_ENGINES.map((engine): MenuItemSpec => {
      const logo = reverseSearchLogo(engine.key);
      return {
        label: engine.label,
        icon: logo
          ? createElement("img", {
              src: logo,
              alt: "",
              width: 16,
              height: 16,
              draggable: false,
            })
          : glyph(IconImage),
        /** Baidu and Sogou open an upload page, so they need an image file to upload. */
        hidden:
          "usesImageUrl" in engine && !engine.usesImageUrl
            ? !hasImageFile
            : textOnly || !hasHttpUrl,
        keywords: engine.key === "saucenao" ? "sauce nao anime" : undefined,
        onClick: () => {
          if (batch) {
            void reverseImageSearchForSelection(ids, engine.key);
            return;
          }
          void reverseImageSearch(save, engine.key);
        },
      };
    }),
  ];
}

export interface SupplementalMenuItems {
  copy: Array<MenuItemSpec>;
  details: ReturnType<typeof buildDetailItems>;
  file: Array<MenuItemSpec>;
  more: Array<MenuItemSpec>;
  organization: Array<MenuItemSpec>;
}

export function buildSupplementalItems(
  context: SaveMenuContext,
  maintenanceItems: Array<MenuItemSpec>,
): SupplementalMenuItems {
  const { save, saves, ids, batch, fontActivated, allNotes } = context;
  const details = buildDetailItems(context);

  return {
    copy: [
      {
        label: t("copySaveIdLabel"),
        icon: glyph(IconCopyId),
        shortcut: shortcutGlyphs("save.copy-id"),
        onClick: () => {
          if (batch) {
            void copyIdsForSelection(ids).then(notifyCopy);
            return;
          }
          void copyId(save.id);
        },
      },
    ],
    details,
    organization: [
      {
        label: t("combineImagesLabel"),
        icon: glyph(IconImage),
        hidden: combinableImageCount(saves) < 2,
        onClick: () => {
          const nav = saveLibraryBridge.getNav();
          void window.pond.openCombineImagesWindow({
            ids,
            folderId: nav?.kind === "folder" ? nav.id : null,
          });
        },
      },
      ...details.organization,
    ],
    file: [
      {
        label: fontActivated
          ? t("deactivateFontLabel")
          : t("activateFontLabel"),
        icon: glyph(IconFile),
        hidden: batch || save.mediaType !== "font",
        onClick: () => {
          void setFontActivation(save.id, !fontActivated);
        },
      },
      ...details.file,
    ],
    more: [
      ...maintenanceItems,
      { type: "separator" },
      {
        type: "submenu",
        label: t("changeExtensionLabel"),
        icon: glyph(IconFile),
        hidden: allNotes || !saves.some((item) => item.files.length > 0),
        items: [
          {
            type: "custom",
            render: () => createElement(ExtensionField, { ids }),
          },
        ],
      },
    ],
  };
}
