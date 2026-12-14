/** How this computer makes a Save a phone asked for: through the capture pipeline or file import. */
import type { RequestHandlers } from "./requests";

/** The capture pipeline and file import load only when a phone has asked for a Save. */
export const requestHandlers: RequestHandlers = {
  async saveLink(url) {
    const { enqueue } = await import("../pipeline/enqueue");
    await enqueue(url, { trigger: "library-sync:request" });
  },
  async saveFiles(filePaths, savedAt, id) {
    const { createManualSave } = await import("../manual-import");
    const result = await createManualSave({
      filePaths,
      savedAt,
      sourceId: `iphone:${id}`,
      importedFrom: "iphone",
      inboxChannel: "captures",
    });
    if (!result.ok) throw new Error(result.error);
  },
};
