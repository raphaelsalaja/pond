import { MCP_DEVICE } from "./request-format";
import type { RequestHandlers } from "./requests";

/** The capture pipeline and file import load only when a request arrives. */
export const requestHandlers: RequestHandlers = {
  async saveLink(url) {
    const { enqueue } = await import("../pipeline/enqueue");
    await enqueue(url, { trigger: "library-sync:request" });
  },
  async saveFiles(filePaths, savedAt, id, deviceName) {
    const { createManualSave } = await import("../manual-import");
    const result = await createManualSave({
      filePaths,
      savedAt,
      sourceId: deviceName === MCP_DEVICE ? `mcp:${id}` : `iphone:${id}`,
      importedFrom: deviceName === MCP_DEVICE ? "files" : "iphone",
      inboxChannel: "captures",
    });
    if (!result.ok) throw new Error(result.error);
  },
};
