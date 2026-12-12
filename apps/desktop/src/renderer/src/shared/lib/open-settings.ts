import { SETTINGS_SECTION_ALIASES, SETTINGS_SECTIONS } from "@pond/schema";
import { z } from "zod";
import { getAppRouter } from "@/shared/lib/app-router";
import { settingsDialog } from "@/shared/state/settings-dialog";

const VALID_PATHS = new Set(SETTINGS_SECTIONS.map((section) => section.path));

const ALIASES = new Map(
  SETTINGS_SECTION_ALIASES.map((alias) => [alias.from, alias]),
);

export const DEFAULT_SETTINGS_SECTION = SETTINGS_SECTIONS[0]?.path ?? "general";

let lastSection = DEFAULT_SETTINGS_SECTION;

interface SettingsLocation {
  section: string;
  hash: string | null;
}

export function resolveSettingsSection(section?: string): string {
  const requested = section ?? lastSection;
  const moved = ALIASES.get(requested)?.to ?? requested;
  return VALID_PATHS.has(moved) ? moved : DEFAULT_SETTINGS_SECTION;
}

export function rememberSettingsSection(section: string): void {
  lastSection = resolveSettingsSection(section);
}

/**
 * A row on a page that moved keeps its key, so `setting-images-format` becomes
 * `setting-downloads-format`. Without a row, the link opens at the old page's
 * part of the new one.
 */
function movedHash(from: string, to: string, hash: string | null): string {
  const prefix = `setting-${from}-`;
  if (!hash) return ALIASES.get(from)?.anchor ?? "";
  return hash.startsWith(prefix)
    ? `setting-${to}-${hash.slice(prefix.length)}`
    : hash;
}

export function resolveSettingsLocation(
  section?: string,
  hash?: string,
): SettingsLocation {
  const requested = hash?.replace(/^#/, "") || null;
  const alias = section ? ALIASES.get(section) : undefined;
  if (alias) {
    return {
      section: alias.to,
      hash: movedHash(alias.from, alias.to, requested) || null,
    };
  }
  return { section: resolveSettingsSection(section), hash: requested };
}

/** Opens the Settings dialog over the current page, which stays where it was. */
export function openSettings(section?: string, hash?: string): void {
  const resolved = resolveSettingsLocation(section, hash);
  lastSection = resolved.section;
  settingsDialog.open(resolved.section, resolved.hash);
}

/** `AnyRouter` types its state loosely; the last resolved href is a string or nothing yet. */
const ResolvedHrefSchema = z.string().optional().catch(undefined);

const SETTINGS_PATH = /^\/settings(?:\/([^/?#]+))?\/?(?:\?[^#]*)?(?:#(.*))?$/;

/** Opens Settings for a `/settings/<page>#<row>` link. False when the path is another page. */
export function openSettingsPath(path: string): boolean {
  const match = SETTINGS_PATH.exec(path);
  if (!match) return false;
  openSettings(match[1], match[2]);
  return true;
}

/** The page that stays behind the Settings dialog: where the user was, or the Library at launch. */
export function pageBehindSettings(): string {
  const href = ResolvedHrefSchema.parse(
    getAppRouter()?.state.resolvedLocation?.href,
  );
  return href && !href.startsWith("/settings") ? href : "/";
}
