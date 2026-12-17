import type { Prefs } from "@pond/schema";

export type LibraryAccess = Prefs["agent"]["mcpAccess"]["defaults"];

export const NO_LIBRARY_ACCESS = {
  search: false,
  export: false,
  remember: false,
  edit: false,
};

/** Callers resolve the id from the open Library or the switcher before looking up access. */
export function libraryAccess(
  agent: Prefs["agent"],
  id: string | null,
): LibraryAccess {
  if (!id || id === "unbound") return NO_LIBRARY_ACCESS;
  const { defaults, libraries } = agent.mcpAccess;
  const access = Object.hasOwn(libraries, id)
    ? (libraries[id] ?? defaults)
    : defaults;
  return access.search ? access : { ...access, edit: false };
}
