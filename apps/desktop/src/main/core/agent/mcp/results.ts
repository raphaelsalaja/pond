import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import type { JsonObject } from "@pond/schema/json";
import log from "electron-log/main.js";
import { z } from "zod";
import type { ConversionQueryResults } from "../../../../shared/conversion-contracts";
import type { LibraryQueryPage } from "../../../../shared/library-query";
import { guestLibrary } from "../../../database/guest";
import { closeDb } from "../../../db";
import { readLibraryPointer } from "../../../lib/library-pointer";
import { invalidatePaths, mcpPaths } from "../../../paths";
import { invalidatePrefs } from "../../prefs";
import type { ToolResult } from "../complete";
import { MCP_ACCESS_OFF, mcpToolAllowed } from "../mcp-access";
import type { McpAccessGroup } from "../mcp-access";
import { readLibrary } from "./libraries";
import type { listSavedViews } from "./library";

export type McpToolBody =
  | ToolResult
  | LibraryQueryPage
  | Awaited<ReturnType<typeof listSavedViews>>
  | ConversionQueryResults[keyof ConversionQueryResults];

const ErrorBodySchema = z.object({ error: z.string() });

/** Keeps the `{ error }` JSON body older hosts parse, and flags it so newer hosts show a failed call. */
export function jsonResult(value: McpToolBody): CallToolResult {
  const text = JSON.stringify(value);
  return ErrorBodySchema.safeParse(value).success
    ? { content: [{ type: "text", text }], isError: true }
    : { content: [{ type: "text", text }] };
}

export function identified<T extends object>(value: T) {
  const library = guestLibrary.getStore()?.library;
  return library ? { ...value, library } : value;
}

export function structuredResult(value: JsonObject): CallToolResult {
  value = identified(value);
  return ErrorBodySchema.safeParse(value).success
    ? jsonResult(value)
    : {
        content: [{ type: "text", text: JSON.stringify(value) }],
        structuredContent: value,
      };
}

export function errorResult(error: string): CallToolResult {
  return jsonResult({ error });
}

const activeCalls = new Set<Promise<CallToolResult>>();

let switching: Promise<void> | undefined;

async function followActiveLibrary(): Promise<void> {
  if (switching) return switching;
  const pointer = readLibraryPointer();
  if (!pointer || pointer === mcpPaths().libraryRoot) return;
  switching = Promise.allSettled(activeCalls)
    .then(() => {
      closeDb();
      invalidatePaths();
      mcpPaths();
      log.info("[pond mcp] following Library switch", pointer);
    })
    .finally(() => {
      switching = undefined;
    });
  return switching;
}

export async function accessError(
  group: McpAccessGroup | "switcher",
): Promise<string | null> {
  await followActiveLibrary();
  invalidatePrefs();
  if (group === "switcher") return null;
  return (await mcpToolAllowed(group)) ? null : MCP_ACCESS_OFF[group];
}

export function withAccess<Args>(
  group: McpAccessGroup | "switcher",
  run: (
    args: Args,
    ctx: ServerContext,
  ) => CallToolResult | Promise<CallToolResult>,
) {
  return async (args: Args, ctx: ServerContext): Promise<CallToolResult> => {
    const call = accessError(group).then((denied) =>
      denied ? errorResult(denied) : run(args, ctx),
    );
    activeCalls.add(call);
    try {
      return await call;
    } finally {
      activeCalls.delete(call);
    }
  };
}

export function withLibrary<Args extends { library?: string }>(
  run: (args: Args) => Promise<CallToolResult>,
) {
  return withAccess<Args>("switcher", async (args) => {
    if (args.library !== undefined)
      return readLibrary(args.library, () => run(args));
    return (await mcpToolAllowed("search"))
      ? run(args)
      : errorResult(MCP_ACCESS_OFF.search);
  });
}
