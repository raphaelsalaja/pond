import type { Prefs } from "@pond/schema";

export type LibraryAccess = Prefs["agent"]["mcpAccess"]["defaults"];

/** Callers resolve the id from the open Library or the switcher before looking up access. */
export function libraryAccess(
  agent: Prefs["agent"],
  id: string | null,
): LibraryAccess {
  if (!id || id === "unbound")
    return { search: false, export: false, remember: false, edit: false };
  const { defaults, libraries } = agent.mcpAccess;
  const access = Object.hasOwn(libraries, id)
    ? (libraries[id] ?? defaults)
    : defaults;
  return access.search ? access : { ...access, edit: false };
}
