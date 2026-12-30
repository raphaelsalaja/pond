import { IPC } from "../../../shared/constants";
import { inShownLibrary } from "../../core/open-library";
import { safeHandle } from "../helpers";
import type { QueryParams } from "./params";
import type { runQuery } from "./registry";

let registry: Promise<typeof runQuery> | null = null;

/**
 * The registry reaches nearly every main module, so it loads after the window
 * is on its way rather than before. Queries that arrive first wait for it.
 */
export function loadQueryRegistry(): Promise<typeof runQuery> {
  registry ??= import("./registry").then(
    (module) => {
      module.registerQueryOperations();
      return module.runQuery;
    },
    (cause: unknown) => {
      /** The next query tries the load again. */
      registry = null;
      throw cause;
    },
  );
  return registry;
}

export function registerQueryHandler(): void {
  safeHandle(IPC.query, async (event, name: string, raw?: QueryParams) => {
    const run = await loadQueryRegistry();
    /** A query still running when another Library opens stays in the one it started in. */
    return inShownLibrary(() => run(event, name, raw));
  });
}
