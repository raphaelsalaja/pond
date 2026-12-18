import { messages } from "@shared/i18n";
import { SHORTCUT_PLATFORM } from "@shared/shortcuts";
import type { ComponentType, ReactNode } from "react";
import { IS_MAC } from "@/shared/lib/platform";
import type { StepId, StepProps } from "../model";
import { ThemeOptions, ThemePreview } from "./appearance";
import { AssistantOptions, AssistantPreview } from "./assistant";
import { Customize } from "./customize";
import { Features } from "./features";
import { Imports } from "./import";
import { Library, Links } from "./library";
import { Mark, Owner } from "./welcome";

const t = messages("onboarding");

interface ProfileCopy {
  new: string;
  existing: string;
}

interface StepSpec {
  layout: "hero" | "split" | "bento";
  title: ProfileCopy;
  description: ProfileCopy;
  primary: ProfileCopy;
  /** Below the description, or the right pane in the split layout. The bento layout passes the header as children. */
  Body: ComponentType<StepProps & { children?: ReactNode }>;
  /** Above the title. */
  Lead?: ComponentType<StepProps>;
  /** Split layout only, below the description. */
  Aside?: ComponentType<StepProps>;
  /** Centered in the footer. */
  Extras?: ComponentType<StepProps>;
}

function same(text: string): ProfileCopy {
  return { new: text, existing: text };
}

export function stepSpec(id: StepId): StepSpec {
  return STEPS[id];
}

/** Names the file manager of this platform, as `FILE_MANAGER` does. */
function libraryNewDescription(): string {
  if (IS_MAC) return t("libraryNewDescriptionMac");
  if (SHORTCUT_PLATFORM === "windows") return t("libraryNewDescriptionWindows");
  return t("libraryNewDescriptionOther");
}

const STEPS = {
  welcome: {
    layout: "split",
    title: {
      new: t("welcomeNewTitle"),
      existing: t("welcomeExistingTitle"),
    },
    description: {
      new: IS_MAC
        ? t("welcomeNewDescriptionMac")
        : t("welcomeNewDescriptionComputer"),
      existing: t("welcomeExistingDescription"),
    },
    primary: same(t("welcomeStartLabel")),
    Lead: Mark,
    Aside: Owner,
    Body: Features,
  },
  customize: {
    layout: "bento",
    title: same(t("customizeTitle")),
    description: same(
      IS_MAC ? t("customizeDescriptionMac") : t("customizeDescriptionComputer"),
    ),
    primary: same(t("continueLabel")),
    Body: Customize,
  },
  appearance: {
    layout: "split",
    title: same(t("appearanceTitle")),
    description: same(t("appearanceDescription")),
    primary: same(t("continueLabel")),
    Aside: ThemeOptions,
    Body: ThemePreview,
  },
  assistant: {
    layout: "split",
    title: same(t("assistantTitle")),
    description: same(t("assistantDescription")),
    primary: same(t("continueLabel")),
    Aside: AssistantOptions,
    Body: AssistantPreview,
  },
  library: {
    layout: "hero",
    title: { new: t("libraryNewTitle"), existing: t("libraryExistingTitle") },
    description: {
      new: libraryNewDescription(),
      existing: t("libraryExistingDescription"),
    },
    primary: { new: t("libraryCreateLabel"), existing: t("libraryOpenLabel") },
    Body: Library,
  },
  import: {
    layout: "hero",
    title: same(t("importTitle")),
    description: same(
      IS_MAC ? t("importDescriptionMac") : t("importDescriptionComputer"),
    ),
    primary: { new: t("importStartLabel"), existing: t("importDoneLabel") },
    Body: Imports,
    Extras: Links,
  },
} satisfies Record<StepId, StepSpec>;
