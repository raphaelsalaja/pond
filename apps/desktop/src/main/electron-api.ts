// oxlint-disable-next-line import/no-namespace -- the plain Node MCP server loads an empty `electron` module, so a named import would fail to link there
import * as electron from "electron";

/** The macOS MCP server runs main code as plain Node, where `electron` is an empty module. */
export const electronApi: Partial<typeof electron> = electron;
