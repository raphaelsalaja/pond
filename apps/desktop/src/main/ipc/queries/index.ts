import { IPC } from "../../../shared/constants";
import { inSenderLibrary } from "../../core/window-library";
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

/**
 * Answers a query in the Library its window shows, and stays there when another opens.
 * The Library is settled before the registry is awaited: a window that closes or switches
 * Library meanwhile must not move a call it already made.
 */
export function answerQuery<Call extends { sender: { id: number } }, R>(
  event: Call,
  name: string,
  raw: QueryParams | undefined,
  load: () => Promise<
    (event: Call, name: string, raw?: QueryParams) => Promise<R>
  >,
): Promise<R> {
  return inSenderLibrary(event.sender.id, async () =>
    (await load())(event, name, raw),
  );
}

export function registerQueryHandler(): void {
  safeHandle(IPC.query, (event, name: string, raw?: QueryParams) =>
    answerQuery(event, name, raw, loadQueryRegistry),
  );
}
