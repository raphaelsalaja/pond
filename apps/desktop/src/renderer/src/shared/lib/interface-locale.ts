import { z } from "zod";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { getAppRouter } from "./app-router";
import { openSettings } from "./open-settings";

/** Survives the reload a language change needs, so the window comes back where it was. */
const RESUME_KEY = "pond:interfaceLocaleResume";

const ResumeSchema = z.object({
  path: z.string(),
  /** Settings is a dialog over the page, not a route, so its page is kept apart. */
  settings: z.string().nullable(),
});

type InterfaceLocaleResume = z.infer<typeof ResumeSchema>;

/** Where the window is: its page, and the Settings page when the dialog is open over it. */
export function currentResume(
  path: string,
  dialog: { open: boolean; section: string },
): InterfaceLocaleResume {
  return { path, settings: dialog.open ? dialog.section : null };
}

/** Reads what the last page load stored. Anything else, including nothing, is a normal launch. */
export function parseResume(
  stored: string | null,
): InterfaceLocaleResume | null {
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    const resume = ResumeSchema.safeParse(parsed);
    return resume.success ? resume.data : null;
  } catch {
    return null;
  }
}

/** The window's text is read once per page load, so a new language needs a reload. */
export function reloadForInterfaceLocale(): void {
  const path = getAppRouter()?.state.location.href;
  try {
    if (path) {
      const resume = currentResume(path, settingsDialog.get());
      sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
    }
  } catch {
    /** Storage can be full or disabled; the window then opens its usual first page. */
  }
  window.location.reload();
}

/** The page to open after a language change, reopening Settings if it was open. Null on a normal launch. */
export function resumeAfterInterfaceLocale(): string | null {
  if (!("sessionStorage" in globalThis)) return null;
  let resume: InterfaceLocaleResume | null;
  try {
    resume = parseResume(sessionStorage.getItem(RESUME_KEY));
    sessionStorage.removeItem(RESUME_KEY);
  } catch {
    return null;
  }
  if (resume?.settings) openSettings(resume.settings);
  return resume?.path ?? null;
}
