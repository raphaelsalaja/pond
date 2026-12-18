import { messages } from "@shared/i18n";
import type { ReactNode } from "react";
import { IS_MAC } from "@/shared/lib/platform";
import type { StepProps } from "../../model";
import { CaptionedPhoto, ScannedText, SimilarPhotos } from "./image";
import { SearchPalette, TitlesPalette } from "./results";
import { LoginDock, MenuBarStatus, SoundToast } from "./system";
import { SuggestedTags } from "./tags";
import { Tile } from "./tile";
import type { TileSpec } from "./tile";
import { TranscriptPlayer } from "./transcript";
import styles from "./styles.module.css";

const t = messages("onboarding");

const TILES: ReadonlyArray<TileSpec> = [
  {
    id: "semanticSearch",
    title: t("customizeSemanticSearchTitle"),
    area: "search",
    visual: <SearchPalette />,
  },
  {
    id: "enableOcr",
    title: t("customizeOcrTitle"),
    area: "ocr",
    visual: <ScannedText />,
  },
  {
    id: "soundsEnabled",
    title: t("customizeSoundsTitle"),
    area: "sounds",
    visual: <SoundToast />,
  },
  {
    id: "launchAtLogin",
    title: t("customizeLaunchAtLoginTitle"),
    area: "launch",
    visual: <LoginDock />,
  },
  {
    id: "enableTranscript",
    title: t("customizeTranscriptTitle"),
    area: "transcript",
    visual: <TranscriptPlayer />,
  },
  {
    id: "enableCaption",
    title: t("customizeCaptionTitle"),
    area: "caption",
    visual: <CaptionedPhoto />,
  },
  {
    id: "enableClip",
    title: t("customizeSimilarTitle"),
    area: "similar",
    visual: <SimilarPhotos />,
  },
  {
    id: "enableSuggestedTags",
    title: t("customizeSuggestedTagsTitle"),
    area: "tags",
    visual: <SuggestedTags />,
  },
  {
    id: "enableAutoTitle",
    title: t("customizeAutoTitleTitle"),
    area: "titles",
    visual: <TitlesPalette />,
  },
  {
    id: "menuBarIcon",
    title: IS_MAC
      ? t("customizeMenuBarTitle")
      : t("customizeNotificationAreaTitle"),
    area: "menu",
    visual: <MenuBarStatus />,
  },
];

export function Customize({
  children,
  ...props
}: StepProps & { children?: ReactNode }) {
  return (
    <div className={styles.grid}>
      <div className={styles.intro}>{children}</div>
      {TILES.map((tile) => (
        <Tile key={tile.id} {...props} {...tile} />
      ))}
    </div>
  );
}
