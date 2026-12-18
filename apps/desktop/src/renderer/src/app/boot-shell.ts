import { initScrollFade } from "@pond/ui/scroll-fade";
import { getLocale } from "@shared/i18n";
import { ShellHintSchema } from "@shared/shell-hint";
import type { ShellHint } from "@shared/shell-hint";
import { dismissBootCover } from "@/shared/lib/boot-cover";
import { libraryScopedKey } from "@/shared/lib/library-scope";
import { displayGamut, paintTheme } from "@/shared/lib/paint-theme";

/** Runs from the bundle because the packaged CSP blocks inline <script>. */

const BOOT_FAILSAFE_MS = 4000;

function readStoredShell(): ShellHint {
  try {
    const stored = ShellHintSchema.safeParse(
      JSON.parse(localStorage.getItem(libraryScopedKey("pondShell")) ?? "{}"),
    );
    return stored.success ? stored.data : {};
  } catch {
    return {};
  }
}

export function paintShell(shell: ShellHint): void {
  const doc = document.documentElement;

  const theme =
    shell.theme ??
    (window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light");
  doc.setAttribute("data-theme", theme);
  doc.classList.remove("light", "dark");
  doc.classList.add(theme);

  const { background, foreground, accent, contrast } = shell;
  if (background && foreground && accent) {
    paintTheme({ background, foreground, accent, contrast }, displayGamut());
  }
  doc.setAttribute(
    "data-platform",
    /Mac|iPhone|iPad/i.test(navigator.userAgent) ? "mac" : "other",
  );
}

function armBootFailsafe(): void {
  window.setTimeout(dismissBootCover, BOOT_FAILSAFE_MS);
}

paintShell({ ...readStoredShell(), ...window.__pondShell });
/** Chromium picks Simplified or Traditional Chinese glyphs, and hyphenation, from the page language. */
document.documentElement.lang = getLocale();
performance.mark("pondAppStart");
armBootFailsafe();
initScrollFade();
