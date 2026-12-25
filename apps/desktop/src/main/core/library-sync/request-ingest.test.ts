import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import sharp from "sharp";
import { expect, it } from "vitest";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { publishRequest } from "./publish-request";
import { requestHandlers } from "./request-handlers";
import { processRequests } from "./requests";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

it.skipIf(!nativeAvailable())(
  "imports queued bytes after the original disappears and preserves iPhone attribution",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "pond-request-ingest-"));
    try {
      invalidatePaths();
      const root = join(dir, "Sample.pond");
      resolvePaths(root, dir);
      const db = await getDb();
      const filePath = join(dir, "sample.png");
      await sharp({
        create: { width: 12, height: 12, channels: 3, background: "red" },
      })
        .png()
        .toFile(filePath);
      const id = await publishRequest(root, { filePath }, async () => {});
      rmSync(filePath);
      expect(await processRequests(root, requestHandlers)).toBe(1);
      expect(db.select().from(saves).all()).toMatchObject([
        {
          source: "local",
          sourceId: `mcp:${id}`,
          importedFrom: "files",
          files: [{ kind: "image" }, { kind: "thumbnail" }],
        },
      ]);
      for (const deviceName of ["iPhone", undefined]) {
        const phoneId = deviceName ? "1".repeat(32) : "2".repeat(32);
        const folder = join(root, "requests", phoneId);
        mkdirSync(folder);
        await sharp({
          create: {
            width: 14,
            height: 14,
            channels: 3,
            background: deviceName ? "green" : "blue",
          },
        })
          .png()
          .toFile(join(folder, "phone.png"));
        writeFileSync(
          join(folder, "request.json"),
          JSON.stringify({
            kind: "files",
            files: ["phone.png"],
            createdAt: new Date().toISOString(),
            deviceName,
          }),
        );
        expect(await processRequests(root, requestHandlers)).toBe(1);
        expect(db.select().from(saves).all()).toContainEqual(
          expect.objectContaining({
            sourceId: `iphone:${phoneId}`,
            importedFrom: "iphone",
          }),
        );
      }
    } finally {
      closeDb();
      (await getGlobalDb()).$raw.close();
      invalidatePaths();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
